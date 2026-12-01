import { guidanceLanguages } from "../lib/contracts.js";
import {
  advanceStep,
  applyContextAnswer,
  applyGuidanceIntent,
  clearSession,
  createSession,
  loadSession,
  pushNavigation,
  saveGuidanceFailure,
  saveGuidancePlan,
  saveGuidanceRequest,
  saveSearchResults,
  setContextQuestion,
  setPowerOn,
  stopActiveGuidance,
} from "../lib/session-graph.js";
import { runAiPlanner } from "../lib/ai-planner.js";
import {
  recommendationsToSearchItems,
  recommendSites,
} from "../lib/site-recommender.js";
import { syncBlocklists, verifyDomain } from "../lib/site-trust.js";
import type { ExtMessage, GuidanceFailure, GuidanceRequest, ScrubbedSnapshot } from "../lib/types.js";

let activeRequest: GuidanceRequest | undefined;
let commandQueue: Promise<unknown> = loadSession().then((session) => {
  activeRequest = session?.request;
}).catch(console.error);

function enqueue<T>(command: () => Promise<T>): Promise<T> {
  const next = commandQueue.then(command);
  commandQueue = next.catch(() => {});
  return next;
}

chrome.runtime.onMessage.addListener((msg: ExtMessage, sender, sendResponse) => {
  if (msg?.type === "RANK_ELEMENTS" || msg?.type === "EMBED_TEXTS") return false;
  void enqueue(() => handleMessage(msg, sender))
    .then(sendResponse)
    .catch((err) => {
      console.error("[PointWise SW]", err);
      sendResponse({ error: "PointWise couldn’t complete that action. Try again." });
    });
  return true;
});

function isPrivilegedExtensionSender(sender: chrome.runtime.MessageSender): boolean {
  if (!sender.tab) return true;
  if (typeof chrome.runtime?.getURL !== "function") return false;
  const extRoot = chrome.runtime.getURL("");
  return Boolean(
    sender.url?.startsWith(extRoot) &&
      sender.tab.url?.startsWith(extRoot) &&
      (sender.frameId === undefined || sender.frameId === 0)
  );
}

async function handleMessage(msg: ExtMessage, sender: chrome.runtime.MessageSender) {
  const session = await loadSession();
  switch (msg.type) {
    case "ENABLE_SEARCH":
      if (!isPrivilegedExtensionSender(sender)) return { skipped: true };
      await setPowerOn();
      await setIcon("green");
      return { ok: true };

    case "SAVE_SEARCH_RESULTS":
      if (!isPrivilegedExtensionSender(sender)) return { skipped: true };
      await saveSearchResults(msg.query, msg.results);
      return { ok: true };

    case "RECOMMEND_SITES": {
      if (!isPrivilegedExtensionSender(sender)) return { skipped: true };
      const recommendation = await recommendSites(
        msg.goal,
        msg.locale ?? session?.language ?? "en",
        msg.forceWebSearch ? { forceWebSearch: true } : {}
      );
      const results = recommendationsToSearchItems(recommendation.results);
      await saveSearchResults(msg.goal, results);
      return { ok: true, recommendation, results };
    }

    case "VERIFY_DOMAIN": {
      const trust = await verifyDomain(msg.url);
      return { ok: true, trust };
    }

    case "GET_SESSION_STATE":
      return {
        on: Boolean(session?.on),
        guiding: Boolean(session?.guiding),
        taskGoal: session?.taskGoal ?? "",
      };

    case "TOGGLE_ON": {
      if (!session?.on || !isPrivilegedExtensionSender(sender) || !msg.taskGoal.trim()) {
        return { error: "Turn PointWise on and enter a task." };
      }

      const tab = await getActiveWebTab(msg.tabId);
      const requestedUrl = msg.targetUrl ?? tab?.url;
      if (!requestedUrl || !isInjectableUrl(requestedUrl)) {
        return { error: "Open a website in this tab, then choose Guide this page." };
      }
      if (!msg.targetUrl && tab?.status && tab.status !== "complete" && tab.pendingUrl) {
        return { error: "Wait for this page to finish loading, then try again." };
      }
      const targetUrl = safeNormalizedHref(requestedUrl);

      // Search-for-website mode performs an extra site safety verification before opening
      if (msg.targetUrl) {
        const siteCheck = await verifyDomain(targetUrl, { offlineOnly: true }).catch(() => null);
        if (siteCheck?.verdict === "BLOCKED") {
          return { error: `Blocked unsafe website (${siteCheck.domain}): ${siteCheck.reason}` };
        }
      }

      const previousTab = session.tabId;
      activeRequest = undefined;
      if (previousTab !== undefined) await stopOverlay(previousTab);

      const selectedTab = tab?.id === undefined
        ? await chrome.tabs.create({ active: true })
        : tab;
      const tabId = selectedTab.id;
      if (tabId === undefined) return { error: "Could not open a tab for guidance." };

      await createSession(msg.taskGoal, tabId, new URL(targetUrl).origin);
      const currentTabHref = selectedTab.url ? safeNormalizedHref(selectedTab.url) : "";
      if (currentTabHref === targetUrl && selectedTab.status === "complete") {
        await startGuidance(tabId, selectedTab.url ?? targetUrl, msg.taskGoal, false);
      } else {
        await chrome.tabs.update(tabId, { url: targetUrl });
      }
      return { ok: true };
    }

    case "STOP_GUIDANCE":
      activeRequest = undefined;
      await stopActiveGuidance();
      if (session?.tabId !== undefined) await stopOverlay(session.tabId);
      return { ok: true };

    case "TOGGLE_OFF":
      activeRequest = undefined;
      await clearSession();
      await setIcon("blue");
      if (session?.tabId !== undefined) await stopOverlay(session.tabId);
      return { ok: true };

    case "HIGHLIGHT_STEP":
    case "PLAN_NEXT_STEP":
    case "RESCAN":
    case "GUIDANCE_INTENT":
    case "STEP_COMPLETE":
    case "CONTEXT_SUBMITTED": {
      const request = activeRequest;
      if (!session?.on || !session.guiding || !request || request.id !== msg.requestId ||
          session.tabId !== request.tabId ||
          (sender.tab && (sender.tab.id !== request.tabId || sender.frameId !== 0 ||
            !urlsMatch(sender.url, request.pageUrl)))) {
        return { skipped: true };
      }
      if (msg.type === "STEP_COMPLETE") {
        if (sender.tab) await advanceStep(msg.stepIndex + 1);
      } else if (msg.type === "HIGHLIGHT_STEP" || msg.type === "PLAN_NEXT_STEP") {
        if (sender.tab) return { skipped: true };
        const sent = await chrome.tabs
          .sendMessage(request.tabId, msg, { frameId: 0 })
          .then((reply) => Boolean((reply as { ok?: boolean } | undefined)?.ok), () => false);
        if (!sent) {
          await startGuidance(request.tabId, request.pageUrl, session.taskGoal,
            Boolean(session.contextProvided));
        } else if (msg.type === "HIGHLIGHT_STEP") {
          await advanceStep(msg.stepIndex);
        } else {
          await advanceStep((session.currentStepIndex ?? 0) + 1);
        }
      } else if (msg.type === "GUIDANCE_INTENT") {
        if (!sender.tab) return { skipped: true };
        if (msg.intent.kind === "language" && !Object.hasOwn(guidanceLanguages, msg.intent.language)) {
          return { skipped: true };
        }
        const updated = await applyGuidanceIntent(msg.intent);
        if (!updated || activeRequest !== request) return { skipped: true };
        await startGuidance(request.tabId, request.pageUrl, updated.taskGoal,
          Boolean(updated.contextProvided), msg.intent.kind === "lost");
      } else if (msg.type === "RESCAN") {
        if (!sender.tab) {
          const tab = await getActiveWebTab(msg.tabId ?? request.tabId);
          if (tab?.id !== request.tabId || !urlsMatch(tab.url, request.pageUrl) || tab.pendingUrl ||
              activeRequest !== request) {
            return { error: "Return to the tab you were guiding, then try again." };
          }
        }
        await startGuidance(request.tabId, request.pageUrl, session.taskGoal,
          Boolean(session.contextProvided));
      } else {
        if (session.contextRequestId !== request.id) return { skipped: true };
        const updated = await applyContextAnswer(msg.answer);
        if (updated && activeRequest === request) {
          await startGuidance(request.tabId, request.pageUrl, updated.taskGoal, true);
        }
      }
      return { ok: true };
    }

    default:
      return { error: "Unknown message type" };
  }
}

async function startGuidance(tabId: number, pageUrl: string, taskGoal: string, contextProvided: boolean, lost = false) {
  const request = { id: crypto.randomUUID(), tabId, pageUrl };
  activeRequest = request;
  await saveGuidanceRequest(request);
  if (activeRequest !== request) return;
  void runGuidance(request, taskGoal, contextProvided, lost).catch((error) => {
    console.error("[PointWise guidance]", error);
    return enqueue(() => publishFailure(request, {
      message: "PointWise couldn’t start guidance on this page. Reload the page and try again.",
      recovery: "retry",
    }));
  }).catch(console.error);
}

async function publishFailure(request: GuidanceRequest, failure: GuidanceFailure): Promise<void> {
  if (activeRequest !== request) return;
  const tab = await chrome.tabs.get(request.tabId).catch(() => null);
  if (activeRequest !== request || !urlsMatch(tab?.url, request.pageUrl) || tab?.pendingUrl) return;

  await saveGuidanceFailure(failure);
  if (activeRequest === request) {
    await chrome.tabs.sendMessage(request.tabId, {
      type: "PLAN_ERROR", requestId: request.id, ...failure,
    } satisfies ExtMessage, { frameId: 0 }).catch(() => {});
  }
}

async function runGuidance(
  request: GuidanceRequest,
  taskGoal: string,
  contextProvided: boolean,
  lost: boolean
): Promise<void> {
  const { id: requestId, tabId, pageUrl } = request;
  const target = { frameId: 0 };
  const loaded = await chrome.tabs.sendMessage(tabId, { type: "PING" }, target)
    .then((reply) => Boolean(reply?.ok), () => false);
  if (activeRequest !== request) return;
  if (!loaded) {
    if (typeof chrome.scripting?.executeScript !== "function") {
      throw new Error("Scripting permission is unavailable for this tab.");
    }
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content/content-main.js"] });
  }
  if (activeRequest !== request) return;

  const session = await loadSession();
  if (activeRequest !== request) return;
  const language = session?.language ?? "en";
  let activated = await chrome.tabs.sendMessage(tabId, {
    type: "GUIDANCE_START", requestId, pageUrl, language,
  } satisfies ExtMessage, target).catch(() => null);
  if (!activated?.ok && activeRequest === request) {
    await new Promise((resolve) => setTimeout(resolve, 80));
    activated = await chrome.tabs.sendMessage(tabId, {
      type: "GUIDANCE_START", requestId, pageUrl, language,
    } satisfies ExtMessage, target).catch(() => null);
  }
  if (activeRequest !== request) return;
  if (!activated?.ok) throw new Error("The page did not activate the guidance overlay.");

  const plan = await runAiPlanner({
    taskGoal,
    pageUrl,
    contextProvided,
    language,
    ...(lost ? { lost: true, visitedPages: session?.nodes.slice(-5).map(node => node.origin) ?? [] } : {}),
    guidePage: async () => {
      if (activeRequest !== request) return null;
      const reply = await chrome.tabs.sendMessage(tabId, {
        type: "COLLECT_SNAPSHOT", requestId,
      } satisfies ExtMessage, target).catch(() => null) as { snapshot?: ScrubbedSnapshot } | null;
      return activeRequest === request ? reply?.snapshot ?? null : null;
    },
  });

  await enqueue(async () => {
    if (activeRequest !== request) return;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || activeRequest !== request || !urlsMatch(tab.url, pageUrl) || tab.pendingUrl) return;

    let message: ExtMessage;
    if (plan.needsContext && plan.clarifyingQuestion) {
      await setContextQuestion(plan.clarifyingQuestion, requestId);
      if (activeRequest !== request) return;
      let popupOpened = false;
      if (tab.active && tab.windowId !== undefined && typeof chrome.sidePanel?.open === "function") {
        popupOpened = await chrome.sidePanel.open({ windowId: tab.windowId })
          .then(() => true, () => false);
      } else if (tab.active && typeof chrome.action?.openPopup === "function") {
        popupOpened = await chrome.action.openPopup({ windowId: tab.windowId })
          .then(() => true, () => false);
      }
      message = { type: "CONTEXT_REQUIRED", requestId, question: plan.clarifyingQuestion, popupOpened };
    } else if (plan.error || plan.steps.length === 0) {
      await publishFailure(request, {
        message: plan.error ?? "No matching actionable steps found on this page.",
        recovery: plan.recovery ?? "rescan",
      });
      return;
    } else {
      await saveGuidancePlan(plan, 0);
      if (activeRequest !== request) return;
      message = { type: "PLAN_READY", requestId, plan };
    }
    if (activeRequest === request) {
      await chrome.tabs.sendMessage(tabId, message, target).catch(() => {});
    }
  });
}

function stopOverlay(tabId: number): Promise<unknown> {
  return chrome.tabs.sendMessage(tabId, { type: "TOGGLE_OFF" }, { frameId: 0 }).catch(() => {});
}

function isInjectableUrl(url: string): boolean {
  return url.startsWith("http://") || url.startsWith("https://");
}

function safeNormalizedHref(url: string): string {
  try {
    return new URL(url).href.replace(/#$/, "");
  } catch {
    return url.replace(/#$/, "");
  }
}

function urlsMatch(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return a === b || safeNormalizedHref(a) === safeNormalizedHref(b);
}

async function getActiveWebTab(preferredTabId?: number): Promise<chrome.tabs.Tab | undefined> {
  if (preferredTabId !== undefined && typeof chrome.tabs?.get === "function") {
    const preferred = await chrome.tabs.get(preferredTabId).catch(() => null);
    if (preferred && !preferred.url?.startsWith("chrome-extension://")) {
      return preferred;
    }
  }
  const currentTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  const candidate = currentTabs[0];
  if (candidate && !candidate.url?.startsWith("chrome-extension://")) {
    return candidate;
  }
  const normalTabs = await chrome.tabs.query({ active: true, windowType: "normal" }).catch(() => []);
  const normalActive = normalTabs.find((t) => !t.url?.startsWith("chrome-extension://"));
  if (normalActive) return normalActive;
  const allNormal = await chrome.tabs.query({ windowType: "normal" }).catch(() => []);
  return allNormal.find((t) => t.url && isInjectableUrl(t.url)) ?? candidate;
}

function configureSidePanel(): void {
  if (typeof chrome === "undefined" || !chrome.sidePanel?.setPanelBehavior) return;
  void chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .then(() => {
      if (typeof chrome.action?.setPopup === "function") {
        return chrome.action.setPopup({ popup: "" });
      }
      return undefined;
    })
    .catch(() => {});
}

async function setIcon(state: "green" | "blue"): Promise<void> {
  await chrome.action.setIcon({
    path: {
      "16": `assets/icons/icon16-${state}.png`,
      "48": `assets/icons/icon48-${state}.png`,
      "128": `assets/icons/icon128-${state}.png`,
    },
  }).catch(() => {});
}

const BLOCKLIST_ALARM_NAME = "pw-blocklist-sync";

function ensureBlocklistSyncAlarm(): void {
  if (typeof chrome === "undefined" || !chrome.alarms) return;
  void chrome.alarms.get(BLOCKLIST_ALARM_NAME, (existing) => {
    if (!existing) {
      chrome.alarms.create(BLOCKLIST_ALARM_NAME, { periodInMinutes: 24 * 60 });
    }
  });
}

if (typeof chrome !== "undefined" && chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === BLOCKLIST_ALARM_NAME) {
      void syncBlocklists().catch((err) => console.warn("[PointWise Blocklist]", err));
    }
  });
}

configureSidePanel();

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanel();
  void setIcon("blue");
  ensureBlocklistSyncAlarm();
  void syncBlocklists().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  configureSidePanel();
  ensureBlocklistSyncAlarm();
  void enqueue(async () => {
    await clearSession();
    await setIcon("blue");
  });
});

chrome.webNavigation.onCommitted.addListener(({ tabId, frameId }) => {
  if (frameId !== 0) return;
  if (activeRequest?.tabId === tabId) activeRequest = undefined;
  void enqueue(async () => {
    const session = await loadSession();
    if (session?.tabId !== tabId) return;
    activeRequest = undefined;
    await saveGuidanceRequest();
  }).catch(console.error);
});

function handleNavigation({ tabId, frameId, url }: chrome.webNavigation.WebNavigationFramedCallbackDetails) {
  if (frameId !== 0 || !isInjectableUrl(url)) return;
  if (activeRequest?.tabId === tabId && !urlsMatch(activeRequest.pageUrl, url)) activeRequest = undefined;

  void enqueue(async () => {
    const session = await loadSession();
    if (!session?.on || !session.guiding || session.tabId !== tabId) return;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!urlsMatch(tab?.url, url) || (tab?.pendingUrl && !urlsMatch(tab.pendingUrl, url))) return;
    if (activeRequest?.tabId === tabId && urlsMatch(activeRequest.pageUrl, url)) return;
    await pushNavigation(tabId, new URL(url).origin);
    await startGuidance(tabId, url, session.taskGoal, Boolean(session.contextProvided));
  }).catch(console.error);
}

chrome.webNavigation.onCompleted.addListener(handleNavigation);
chrome.webNavigation.onHistoryStateUpdated.addListener(handleNavigation);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(handleNavigation);

chrome.tabs.onRemoved.addListener((tabId) => {
  if (activeRequest?.tabId === tabId) activeRequest = undefined;
  void enqueue(async () => {
    const session = await loadSession();
    if (session?.tabId !== tabId) return;
    await clearSession();
    await setIcon("blue");
  }).catch(console.error);
});
