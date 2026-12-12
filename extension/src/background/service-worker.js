import {
  CONTENT_ACTIONS,
  CONTENT_EVENTS,
  CORE_EVENTS,
  UI_ACTIONS,
  UI_PORT_NAME
} from "../contracts/messages.js";
import { SessionManager } from "../core/session-manager.js";
import { createStorage } from "../core/storage.js";
import { createModelProvider } from "../model/model-registry.js";
import { LOCAL_MODES, readLmStudioConfig, validateHostConfig } from "../model/lm-studio-config.js";

const CONTENT_FILES = [
  "src/content/scrubber.js",
  "src/content/sensitivity.js",
  "src/content/file-validator.js",
  "src/content/dom-filter.js",
  "src/content/highlighter.js",
  "src/content/nav-tracker.js",
  "src/content/content-main.js"
];

let sitesDbCache = null;
const uiPorts = new Set();
const snapshotDocuments = new WeakMap();

async function loadSitesDb() {
  if (sitesDbCache) return sitesDbCache;
  const url = chrome.runtime.getURL("src/data/gov-sites-db.json");
  const res = await fetch(url);
  sitesDbCache = await res.json();
  return sitesDbCache;
}

function broadcastState(snapshot) {
  for (const port of uiPorts) {
    try {
      port.postMessage({ type: CORE_EVENTS.STATE_UPDATED, payload: snapshot });
    } catch {
      uiPorts.delete(port);
    }
  }
}

async function ensureContentInjected(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: CONTENT_ACTIONS.PING }, { frameId: 0 });
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: CONTENT_FILES
    });
  }
}

function parseScopedPwId(scopedId) {
  const match = String(scopedId || "").match(/^f(\d+):(.+)$/);
  if (!match) return { frameId: 0, rawId: scopedId };
  return { frameId: Number(match[1]), rawId: match[2] };
}

function scopePwId(frameId, rawId) {
  if (!rawId) return "";
  return frameId && frameId !== 0 ? `f${frameId}:${rawId}` : rawId;
}

const tabController = {
  async getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab || null;
  },

  async openTab(url) {
    return chrome.tabs.create({ url, active: true });
  },

  async focusTab(tabId, fallbackUrl) {
    if (tabId) {
      try {
        const tab = await chrome.tabs.get(tabId);
        await chrome.tabs.update(tab.id, { active: true });
        if (tab.windowId !== undefined) {
          await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        }
        return tab;
      } catch {
        // Tab was closed; fall through to reopening fallbackUrl
      }
    }
    if (fallbackUrl) {
      const newTab = await chrome.tabs.create({ url: fallbackUrl, active: true });
      sessionManager.session.targetTabId = newTab.id;
      return newTab;
    }
    return null;
  },

  waitForTabLoad(tabId, timeoutMs = 10000) {
    return new Promise((resolve) => {
      chrome.tabs.get(tabId, (tab) => {
        if (chrome.runtime.lastError || !tab || tab.status === "complete") {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }, timeoutMs);

        function listener(updatedId, info) {
          if (updatedId === tabId && info.status === "complete") {
            clearTimeout(timer);
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          }
        }
        chrome.tabs.onUpdated.addListener(listener);
      });
    });
  },

  async scanDom(tabId, scanOptions = {}) {
    await ensureContentInjected(tabId);
    const frames = (await chrome.webNavigation.getAllFrames({ tabId }).catch(() => null)) || [{ frameId: 0 }];
    const validFrames = frames.filter((f) => {
      const u = f.url || "";
      return !u.startsWith("about:") && !u.includes("doubleclick.net") && !u.includes("googlesyndication.com");
    });

    const settled = await Promise.allSettled(
      (validFrames.length ? validFrames : [{ frameId: 0 }]).map(async (frame) => {
        const res = await chrome.tabs.sendMessage(
          tabId,
          {
            type: CONTENT_ACTIONS.SCAN_DOM,
            options: {
              maxElements: frame.frameId === 0 ? 90 : 45,
              relevanceTerms: scanOptions.relevanceTerms || [],
              isRecovery: Boolean(scanOptions.isRecovery)
            }
          },
          frame.documentId ? { documentId: frame.documentId } : { frameId: frame.frameId }
        );
        return res?.ok && res.snapshot ? { ...frame, snapshot: res.snapshot } : null;
      })
    );

    const snapshots = settled
      .filter((r) => r.status === "fulfilled" && r.value)
      .map((r) => r.value);

    if (snapshots.length === 0) return null;
    const top = snapshots.find((s) => s.frameId === 0)?.snapshot || snapshots[0].snapshot;
    const mergedElements = [];

    for (const { frameId, snapshot } of snapshots) {
      for (const el of snapshot.elements || []) {
        mergedElements.push({
          ...el,
          id: scopePwId(frameId, el.id)
        });
      }
    }

    const snapshot = {
      ...top,
      elements: mergedElements.slice(0, 140)
    };
    snapshotDocuments.set(snapshot, new Map(snapshots.map(({ frameId, documentId }) => [frameId, documentId])));
    return snapshot;
  },

  async highlightTarget(tabId, payload, isCurrent = () => true, snapshot) {
    await ensureContentInjected(tabId);
    const { frameId, rawId } = parseScopedPwId(payload.targetId);
    const frames = (await chrome.webNavigation.getAllFrames({ tabId }).catch(() => null)) || [{ frameId: 0 }];

    for (const frame of frames) {
      if (!isCurrent()) return;
      if (frame.frameId !== frameId) {
        await chrome.tabs
          .sendMessage(tabId, { type: CONTENT_ACTIONS.CLEAR_HIGHLIGHT }, { frameId: frame.frameId })
          .catch(() => {});
      }
    }

    if (!isCurrent()) return;
    const documentId = snapshotDocuments.get(snapshot)?.get(frameId);
    const response = await chrome.tabs.sendMessage(
      tabId,
      {
        type: CONTENT_ACTIONS.HIGHLIGHT_TARGET,
        payload: { ...payload, targetId: rawId }
      },
      documentId ? { documentId } : { frameId }
    ).catch(() => null);
    if ((!response?.ok || !response.found) && isCurrent()) {
      throw new Error("The target changed before PointWise could highlight it. Retry on the current page.");
    }
  },

  async clearHighlight(tabId) {
    const frames = (await chrome.webNavigation.getAllFrames({ tabId }).catch(() => null)) || [{ frameId: 0 }];
    for (const frame of frames) {
      await chrome.tabs
        .sendMessage(tabId, { type: CONTENT_ACTIONS.CLEAR_HIGHLIGHT }, { frameId: frame.frameId })
        .catch(() => {});
    }
  }
};

const sessionManager = new SessionManager({
  storage: createStorage(chrome),
  sitesDb: { sites: [] },
  getModelProvider: (settings, deps) => createModelProvider(settings, deps),
  tabController,
  onStateChange: broadcastState
});

async function ensureDbLoaded() {
  sessionManager.sitesDb = await loadSitesDb();
}

async function handleUiAction(action, payload) {
  await ensureDbLoaded();
  switch (action) {
    case UI_ACTIONS.GET_STATE:
      return sessionManager.getSnapshot();
    case UI_ACTIONS.SET_ENABLED:
      return sessionManager.setEnabled(payload?.enabled);
    case UI_ACTIONS.SET_MODE:
      return sessionManager.setMode(payload?.mode);
    case UI_ACTIONS.SUBMIT_QUERY:
      return sessionManager.submitQuery(payload?.query);
    case UI_ACTIONS.ANSWER_CLARIFICATION:
      return sessionManager.answerClarification(payload?.answers);
    case UI_ACTIONS.SELECT_SITE:
      return sessionManager.selectSite(payload?.siteId);
    case UI_ACTIONS.CONFIRM_PLAN:
      return sessionManager.confirmPlan();
    case UI_ACTIONS.CANCEL_PLAN:
      return sessionManager.cancelPlan();
    case UI_ACTIONS.ADVANCE_STEP:
      return sessionManager.advanceStepManual();
    case UI_ACTIONS.RETURN_TO_TASK:
      return sessionManager.returnToTask();
    case UI_ACTIONS.RESET_TASK:
      return sessionManager.resetTask();
    case UI_ACTIONS.CLOSE_EXTENSION:
      return sessionManager.closeExtension();
    case UI_ACTIONS.UPDATE_SETTINGS:
      if (!payload || !["groq", "gemini", "slm-local", ...LOCAL_MODES].includes(payload.provider)) {
        throw new Error("Choose a PointWise inference provider in Settings.");
      }
      if (LOCAL_MODES.includes(payload.provider)) {
        validateHostConfig(readLmStudioConfig(payload));
      }
      return sessionManager.updateSettings(payload);
    default:
      throw new Error(`Unknown UI action: ${action}`);
  }
}

chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});

function isPanelSender(sender) {
  return sender?.id === chrome.runtime.id &&
    sender.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL("src/ui/panel.html");
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== UI_PORT_NAME || !isPanelSender(port.sender)) return;
  uiPorts.add(port);

  port.onMessage.addListener(async (msg) => {
    if (!msg || typeof msg.id !== "string") return;
    let response;
    try {
      const data = await handleUiAction(msg.type, msg.payload);
      response = { id: msg.id, ok: true, data };
    } catch (err) {
      response = { id: msg.id, ok: false, error: err?.message || "Action failed" };
    }
    try { port.postMessage(response); } catch { uiPorts.delete(port); }
  });

  port.onDisconnect.addListener(() => {
    uiPorts.delete(port);
  });

  ensureDbLoaded()
    .then(() => sessionManager.getSnapshot())
    .then((snap) => port.postMessage({ type: CORE_EVENTS.STATE_UPDATED, payload: snap }))
    .catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message?.type;
  if (!type) return false;

  if (Object.values(UI_ACTIONS).includes(type)) {
    if (!isPanelSender(sender)) return false;
    handleUiAction(type, message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || "Action failed" }));
    return true;
  }

  if (type === CONTENT_EVENTS.USER_INTERACTION && sender.tab?.id) {
    const scopedId = scopePwId(sender.frameId, message.payload?.pwId);
    ensureDbLoaded()
      .then(() =>
        sessionManager.handleUserInteraction({
          ...message.payload,
          tabId: sender.tab.id,
          pwId: scopedId
        })
      )
      .catch(() => {});
    return false;
  }

  if (type === CONTENT_EVENTS.PAGE_MUTATED && sender.tab?.id) {
    ensureDbLoaded()
      .then(() =>
        sessionManager.handlePageMutated({
          tabId: sender.tab.id,
          url: sender.tab.url || sender.url
        })
      )
      .catch(() => {});
    return false;
  }

  return false;
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await ensureDbLoaded();
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  await sessionManager.handleTabActivated(tabId, tab?.url || "");
  broadcastState(await sessionManager.getSnapshot());
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await ensureDbLoaded();
  await sessionManager.handleTabUpdated(tabId, changeInfo, tab);
  if (changeInfo.status === "complete" || changeInfo.url) {
    broadcastState(await sessionManager.getSnapshot());
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ensureDbLoaded();
  await sessionManager.init();
  if (sessionManager.session.targetTabId === tabId) {
    await sessionManager.handleTabActivated(-1, "");
  }
});

chrome.webNavigation?.onCreatedNavigationTarget?.addListener(async (details) => {
  await ensureDbLoaded();
  await sessionManager.init();
  sessionManager.handleChildTabCreated(details.sourceTabId, { id: details.tabId, url: details.url });
});
