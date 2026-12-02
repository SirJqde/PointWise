// ============================================================
// PointFlow — MV3 Background Service Worker
// Integrates PointFlow multi-step navigation, tab state, and
// ad-filtered content scripts with the local ONNX SLM,
// selectable proxy model, Cloudflare proxy, and diagnostics.
// ============================================================

import { analyzePageForPointFlow } from "../lib/ai-planner.js";
import {
  loadDiagnosticsState,
  readMemorySample,
  recordPlanOutcome,
  recordSessionEnded,
  recordStepCompleted,
  resetDiagnosticsState,
  type DiagnosticsSnapshot,
  type OffscreenDiagnostics,
} from "../lib/diagnostics.js";
import {
  formatEngineSummary,
  loadExtensionSettings,
  saveExtensionSettings,
} from "../lib/settings.js";
import { recommendSites } from "../lib/site-recommender.js";
import type {
  ExtMessage,
  PointFlowAnalysisResult,
  PointFlowChoice,
  PointFlowElementDescriptor,
  PointFlowPageContext,
} from "../lib/types.js";

interface StepRecord {
  step: number;
  elementIndex: number | null;
  elementInfo: unknown;
  url: string | null;
  timestamp: number;
}

interface TabState {
  goal: string | null;
  isActive: boolean;
  currentStep: number;
  steps: StepRecord[];
  lastPageContext: PointFlowPageContext | null;
  lastElements: PointFlowElementDescriptor[] | null;
  status: "idle" | "analyzing" | "waiting" | "navigating" | "completed" | "error";
  currentElementIndex: number | null;
  currentConfidence: number | null;
  contentScriptReady: boolean;
  pendingGoal: boolean;
  lastError: string | null;
  sessionStartedAt: number | null;
}

const tabStates = new Map<number, TabState>();

function createDefaultTabState(): TabState {
  return {
    goal: null,
    isActive: false,
    currentStep: 0,
    steps: [],
    lastPageContext: null,
    lastElements: null,
    status: "idle",
    currentElementIndex: null,
    currentConfidence: null,
    contentScriptReady: false,
    pendingGoal: false,
    lastError: null,
    sessionStartedAt: null,
  };
}

function getOrCreateTabState(tabId: number): TabState {
  let state = tabStates.get(tabId);
  if (!state) {
    state = createDefaultTabState();
    tabStates.set(tabId, state);
  }
  return state;
}

function resetTabState(tabId: number): TabState {
  const existing = tabStates.get(tabId);
  const fresh: TabState = {
    ...createDefaultTabState(),
    contentScriptReady: existing?.contentScriptReady ?? false,
  };
  tabStates.set(tabId, fresh);
  return fresh;
}

function serializeTabState(state: TabState) {
  return {
    goal: state.goal,
    isActive: state.isActive,
    currentStep: state.currentStep,
    steps: [...state.steps],
    lastPageContext: state.lastPageContext,
    lastElements: state.lastElements,
    status: state.status,
    currentElementIndex: state.currentElementIndex,
    currentConfidence: state.currentConfidence,
    contentScriptReady: state.contentScriptReady,
    lastError: state.lastError,
  };
}

function isWebUrl(url?: string | null): boolean {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

function isRestrictedBrowserUrl(url?: string | null): boolean {
  if (!url) return false;
  return /^(chrome|chrome-extension|devtools|edge|about|view-source):/i.test(url);
}

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  try {
    let tabs = await chrome.tabs.query({
      active: true,
      windowType: "normal",
      lastFocusedWindow: true,
    });
    const httpTab = tabs?.find((t) => isWebUrl(t.url) && t.id !== undefined);
    if (httpTab) return httpTab;

    if (!tabs || tabs.length === 0) {
      tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    }
    const currentHttp = tabs?.find((t) => isWebUrl(t.url) && t.id !== undefined);
    if (currentHttp) return currentHttp;

    const allActiveNormal = await chrome.tabs
      .query({ active: true, windowType: "normal" })
      .catch(() => [] as chrome.tabs.Tab[]);
    const anyHttp = allActiveNormal?.find((t) => isWebUrl(t.url) && t.id !== undefined);
    if (anyHttp) return anyHttp;

    return tabs?.[0] ?? allActiveNormal?.[0] ?? null;
  } catch (err) {
    console.error("[PointFlow] Failed to get active tab:", err);
    return null;
  }
}

async function getActiveTabId(): Promise<number | null> {
  const tab = await getActiveTab();
  return tab?.id ?? null;
}

async function sendToContentScript(tabId: number, msg: Record<string, unknown>): Promise<unknown> {
  if (typeof tabId !== "number" || tabId < 0) return null;
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch (err) {
    console.warn(
      `[PointFlow] Failed to reach content script in tab ${tabId}:`,
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

async function sendToSidePanel(msg: Record<string, unknown>): Promise<unknown> {
  try {
    return await chrome.runtime.sendMessage({
      ...msg,
      target: "sidepanel",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (
      !message.includes("Receiving end does not exist") &&
      !message.includes("Could not establish connection")
    ) {
      console.warn("[PointFlow] Failed to send message to side panel:", err);
    }
    return null;
  }
}

function configureSidePanel(): void {
  if (typeof chrome === "undefined" || !chrome.sidePanel?.setPanelBehavior) return;
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((err) => {
    console.error("[PointFlow] Error configuring side panel behavior:", err);
  });
}

configureSidePanel();

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanel();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanel();
  void resetDiagnosticsState().catch(console.error);
});

async function ensureContentScriptsInjected(tabId: number): Promise<boolean> {
  try {
    if (!chrome.scripting) return false;

    await chrome.scripting
      .insertCSS({
        target: { tabId },
        files: ["content/content-styles.css"],
      })
      .catch(() => {});

    await chrome.scripting.executeScript({
      target: { tabId },
      files: [
        "content/dom-extractor.js",
        "content/ad-detector.js",
        "content/element-highlighter.js",
        "content/pointer-overlay.js",
        "content/navigation-detector.js",
        "content/content-main.js",
      ],
    });

    return true;
  } catch (err) {
    console.warn(
      `[PointFlow] Failed to inject content scripts into tab ${tabId}:`,
      err instanceof Error ? err.message : err
    );
    return false;
  }
}

async function handleContentScriptReady(tabId: number) {
  const state = getOrCreateTabState(tabId);
  state.contentScriptReady = true;

  const hasActiveGoal =
    Boolean(state.goal) &&
    (state.pendingGoal || (state.isActive && state.status !== "completed" && state.status !== "error"));

  if (hasActiveGoal) {
    state.pendingGoal = false;
    state.status = "analyzing";

    await sendToContentScript(tabId, {
      type: "START_NAVIGATION",
      goal: state.goal,
      currentStep: state.currentStep,
      steps: state.steps,
    });

    await sendToSidePanel({
      type: "STATUS_UPDATE",
      tabId,
      ...serializeTabState(state),
    });
  }

  return { success: true, tabId };
}

function mapConfidenceLevel(conf?: number): "high" | "medium" | "low" | undefined {
  if (typeof conf !== "number") return undefined;
  if (conf >= 0.7) return "high";
  if (conf >= 0.45) return "medium";
  return "low";
}

async function handleAnalyzePage(tabId: number, message: Record<string, unknown>) {
  const state = getOrCreateTabState(tabId);
  const pageContext = (message["pageContext"] as PointFlowPageContext | null) ?? null;
  const elements = Array.isArray(message["elements"])
    ? (message["elements"] as PointFlowElementDescriptor[])
    : [];
  const goal = typeof message["goal"] === "string" ? message["goal"] : undefined;
  const navigationHistory = Array.isArray(message["navigationHistory"])
    ? (message["navigationHistory"] as { text?: string; url?: string }[])
    : undefined;

  state.lastPageContext = pageContext;
  state.lastElements = elements;
  if (goal) state.goal = goal;

  const activeGoal = state.goal;
  if (!activeGoal) {
    state.status = "idle";
    return { success: false, error: "No active goal set for this tab." };
  }

  state.isActive = true;
  state.status = "analyzing";
  state.lastError = null;
  if (!state.sessionStartedAt) {
    state.sessionStartedAt = Date.now();
  }

  await sendToSidePanel({
    type: "STATUS_UPDATE",
    tabId,
    ...serializeTabState(state),
  });

  const goalSnapshot = state.goal;
  const urlSnapshot = pageContext?.url || "";
  const startedAt = Date.now();

  try {
    const result: PointFlowAnalysisResult = await analyzePageForPointFlow({
      goal: activeGoal,
      pageContext,
      elements,
      ...(navigationHistory ? { navigationHistory } : {}),
    });

    const durationMs = Date.now() - startedAt;

    // Stale-response guard if user stopped or navigated away during inference
    const currentState = tabStates.get(tabId);
    if (
      !currentState ||
      !currentState.isActive ||
      currentState.goal !== goalSnapshot ||
      (urlSnapshot && currentState.lastPageContext?.url !== urlSnapshot)
    ) {
      return { success: true, stale: true };
    }

    const plannerSource = result.plannerSource ?? "local";
    const confValue =
      result.type === "single" ? result.result.confidence : undefined;

    await recordPlanOutcome(
      {
        source: plannerSource,
        resultType: result.type,
        ...(mapConfidenceLevel(confValue) ? { confidence: mapConfidenceLevel(confValue)! } : {}),
      },
      durationMs
    );

    switch (result.type) {
      case "single": {
        const { elementIndex, instruction, reason, confidence, autoClick } = result.result;
        state.currentElementIndex = elementIndex;
        state.currentConfidence = confidence;
        state.status = "waiting";

        await sendToContentScript(tabId, {
          type: "HIGHLIGHT_ELEMENT",
          elementIndex,
          instruction,
          reason: reason ?? "",
          reasoning: reason ?? "",
          confidence,
          autoClick: Boolean(autoClick),
        });

        await sendToSidePanel({
          type: "ANALYSIS_RESULT",
          tabId,
          result,
          ...serializeTabState(state),
        });
        break;
      }

      case "multiple": {
        state.currentElementIndex = null;
        state.currentConfidence = null;
        state.status = "waiting";

        await sendToContentScript(tabId, {
          type: "SHOW_CHOICES",
          choices: result.result.choices,
          instruction: result.result.instruction ?? "",
          message: result.result.message ?? "",
        });

        await sendToSidePanel({
          type: "ANALYSIS_RESULT",
          tabId,
          result,
          ...serializeTabState(state),
        });
        break;
      }

      case "completed": {
        state.currentElementIndex = null;
        state.currentConfidence = null;
        state.status = "completed";
        state.isActive = false;
        state.pendingGoal = false;
        if (state.sessionStartedAt) {
          await recordSessionEnded(Date.now() - state.sessionStartedAt);
          state.sessionStartedAt = null;
        }

        await sendToContentScript(tabId, {
          type: "NAVIGATION_COMPLETED",
          message: result.result.message || "Goal completed",
        });

        await sendToSidePanel({
          type: "GOAL_COMPLETED",
          tabId,
          message: result.result.message || "Goal completed!",
          result,
          ...serializeTabState(state),
        });
        break;
      }

      case "none": {
        state.currentElementIndex = null;
        state.currentConfidence = null;
        state.status = "waiting";

        await sendToSidePanel({
          type: "ANALYSIS_RESULT",
          tabId,
          result,
          ...serializeTabState(state),
        });
        break;
      }
    }

    return { success: true, result, status: state.status };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "Failed to analyze page";
    console.error("[PointFlow] Error analyzing page:", err);
    state.status = "error";
    state.lastError = errorMessage;

    await recordPlanOutcome(
      { source: "proxy", resultType: "none", error: true },
      Date.now() - startedAt
    );

    await sendToSidePanel({
      type: "ERROR",
      tabId,
      error: errorMessage,
      ...serializeTabState(state),
    });

    return { success: false, error: errorMessage };
  }
}

async function handleUserClicked(
  tabId: number,
  message: Record<string, unknown>,
  sender: chrome.runtime.MessageSender
) {
  const state = getOrCreateTabState(tabId);
  const elementIndex =
    typeof message["elementIndex"] === "number" ? message["elementIndex"] : null;
  const elementInfo = message["elementInfo"] ?? null;

  state.currentStep += 1;
  const stepRecord: StepRecord = {
    step: state.currentStep,
    elementIndex,
    elementInfo,
    url: sender?.tab?.url || state.lastPageContext?.url || null,
    timestamp: Date.now(),
  };

  state.steps.push(stepRecord);
  state.currentElementIndex = elementIndex;
  state.currentConfidence = null;
  state.status = "navigating";

  await recordStepCompleted();

  await sendToSidePanel({
    type: "STEP_COMPLETED",
    tabId,
    step: stepRecord,
    ...serializeTabState(state),
  });

  return {
    success: true,
    currentStep: state.currentStep,
    step: stepRecord,
  };
}

async function handleContentError(tabId: number, message: Record<string, unknown>) {
  const state = getOrCreateTabState(tabId);
  const rawErr = message["error"];
  const errorMessage =
    typeof rawErr === "string"
      ? rawErr
      : (rawErr as { message?: string } | undefined)?.message || "Unknown content script error";

  state.status = "error";
  state.lastError = errorMessage;

  await sendToSidePanel({
    type: "ERROR",
    tabId,
    error: errorMessage,
    ...serializeTabState(state),
  });

  return { success: true };
}

async function handleSetGoal(message: Record<string, unknown>) {
  const explicitTabId = typeof message["tabId"] === "number" ? message["tabId"] : null;
  const activeTab =
    explicitTabId !== null
      ? (typeof chrome.tabs.get === "function"
          ? await chrome.tabs.get(explicitTabId).catch(() => null)
          : null)
      : await getActiveTab();
  const tabId = explicitTabId ?? activeTab?.id ?? null;

  if (tabId === null) {
    const error = "No active tab found.";
    await sendToSidePanel({ type: "ERROR", error });
    return { success: false, error };
  }

  const goal = typeof message["goal"] === "string" ? message["goal"].trim() : "";
  if (!goal) {
    return { success: false, error: "Goal cannot be empty." };
  }

  // If currently on a chrome://, edge://, about:blank, or extension page, offer matching websites
  if (isRestrictedBrowserUrl(activeTab?.url)) {
    const recRes = await recommendSites(goal, "en").catch(() => null);
    const error =
      recRes && recRes.results.length > 0
        ? "This tab isn't a website yet. Pick a verified site below to open and start navigation."
        : "Cannot access this browser page. Open a regular website or use Find Site.";
    await sendToSidePanel({
      type: "SITE_SUGGESTIONS",
      tabId,
      goal,
      recommendations: recRes,
      message: error,
    });
    return { success: false, tabId, needsWebsiteSelection: true, recommendations: recRes, error };
  }

  const state = resetTabState(tabId);
  state.goal = goal;
  state.isActive = true;
  state.status = "analyzing";
  state.pendingGoal = false;
  state.sessionStartedAt = Date.now();

  await sendToSidePanel({
    type: "STATUS_UPDATE",
    tabId,
    ...serializeTabState(state),
  });

  let response = (await sendToContentScript(tabId, {
    type: "START_NAVIGATION",
    goal,
  })) as { success?: boolean; error?: string } | null;

  if (response === null) {
    const injected = await ensureContentScriptsInjected(tabId);
    if (injected) {
      response = (await sendToContentScript(tabId, {
        type: "START_NAVIGATION",
        goal,
      })) as { success?: boolean; error?: string } | null;
    }
  }

  if (response === null) {
    const recRes = await recommendSites(goal, "en").catch(() => null);
    if (recRes && recRes.results.length > 0) {
      state.status = "idle";
      state.isActive = false;
      state.sessionStartedAt = null;
      await sendToSidePanel({
        type: "SITE_SUGGESTIONS",
        tabId,
        goal,
        recommendations: recRes,
        message: "Cannot inject on this tab — open one of these verified websites instead.",
      });
      return {
        success: false,
        tabId,
        needsWebsiteSelection: true,
        recommendations: recRes,
        error: "Cannot access this page.",
      };
    }

    const error =
      "Cannot access this page. Try navigating to a regular website (not a chrome:// or extension page) and try again.";
    state.status = "error";
    state.isActive = false;
    state.sessionStartedAt = null;
    state.lastError = error;

    await sendToSidePanel({
      type: "ERROR",
      tabId,
      error,
      ...serializeTabState(state),
    });

    return { success: false, tabId, error };
  }

  if (response.success === false) {
    const error = response.error || "Failed to start navigation on this page.";
    state.status = "error";
    state.isActive = false;
    state.sessionStartedAt = null;
    state.lastError = error;

    await sendToSidePanel({
      type: "ERROR",
      tabId,
      error,
      ...serializeTabState(state),
    });

    return { success: false, tabId, error };
  }

  state.contentScriptReady = true;
  state.pendingGoal = false;

  return {
    success: true,
    tabId,
    state: serializeTabState(state),
  };
}

async function handleStopNavigation(message: Record<string, unknown>) {
  const tabId =
    typeof message["tabId"] === "number" ? message["tabId"] : await getActiveTabId();
  if (tabId === null) {
    return { success: false, error: "No active tab found." };
  }

  const prev = tabStates.get(tabId);
  if (prev?.isActive && prev.sessionStartedAt) {
    await recordSessionEnded(Date.now() - prev.sessionStartedAt);
  }

  await sendToContentScript(tabId, { type: "STOP_NAVIGATION" });

  const state = resetTabState(tabId);

  await sendToSidePanel({
    type: "NAVIGATION_STOPPED",
    tabId,
    ...serializeTabState(state),
  });

  return {
    success: true,
    tabId,
    state: serializeTabState(state),
  };
}

async function handleAutoClick(message: Record<string, unknown>) {
  const tabId =
    typeof message["tabId"] === "number" ? message["tabId"] : await getActiveTabId();
  if (tabId === null) {
    return { success: false, error: "No active tab found." };
  }

  const state = getOrCreateTabState(tabId);
  const elementIndex =
    typeof message["elementIndex"] === "number"
      ? message["elementIndex"]
      : state.currentElementIndex;

  if (elementIndex === null || elementIndex === undefined) {
    return { success: false, error: "No current element index available for auto-click." };
  }

  const response = (await sendToContentScript(tabId, {
    type: "AUTO_CLICK",
    elementIndex,
    ...(state.currentConfidence !== null ? { confidence: state.currentConfidence } : {}),
  })) as { success?: boolean; clicked?: boolean; blocked?: boolean; reason?: string } | null;

  if (response === null) {
    return { success: false, error: "Failed to reach content script for auto-click." };
  }

  if (response.blocked || response.success === false) {
    const reason = response.reason || "Auto-click was blocked for safety — please click it yourself.";
    await sendToSidePanel({
      type: "STATUS_UPDATE",
      tabId,
      status: "waiting",
      message: reason,
    });
    return { success: false, blocked: Boolean(response.blocked), error: reason };
  }

  state.currentStep += 1;
  state.status = "navigating";
  await recordStepCompleted();

  await sendToSidePanel({
    type: "STEP_COMPLETED",
    tabId,
    ...serializeTabState(state),
  });

  return { success: true, tabId, elementIndex };
}

async function handleGetStatus(message: Record<string, unknown>) {
  const [activeTab, settings] = await Promise.all([
    typeof message["tabId"] === "number"
      ? Promise.resolve({ id: message["tabId"] } as chrome.tabs.Tab)
      : getActiveTab(),
    loadExtensionSettings(),
  ]);
  const tabId = activeTab?.id ?? null;
  const engineSummary = formatEngineSummary(settings);
  const safeSettings = {
    engineMode: settings.engineMode,
    geminiModel: settings.geminiModel,
  };

  if (tabId === null) {
    return {
      success: false,
      error: "No active tab found.",
      state: createDefaultTabState(),
      engineSummary,
      settings: safeSettings,
      isWebUrl: false,
    };
  }

  const state = getOrCreateTabState(tabId);
  const serialized = serializeTabState(state);
  return {
    success: true,
    tabId,
    isWebUrl: isWebUrl(activeTab?.url),
    tabUrl: activeTab?.url ?? null,
    ...serialized,
    state: serialized,
    engineSummary,
    settings: safeSettings,
  };
}

async function handleRecommendSites(message: Record<string, unknown>) {
  const goal = typeof message["goal"] === "string" ? message["goal"].trim() : "";
  const forceWebSearch = Boolean(message["forceWebSearch"]);
  const result = await recommendSites(goal, "en", { forceWebSearch });
  return {
    ok: true,
    success: true,
    ...result,
  };
}

async function handleOpenSiteForGuidance(message: Record<string, unknown>) {
  const rawUrl = typeof message["url"] === "string" ? message["url"].trim() : "";
  if (!isWebUrl(rawUrl)) {
    return { ok: false, success: false, error: "Invalid website URL." };
  }
  const goal = typeof message["goal"] === "string" ? message["goal"].trim() : "";

  const currentTabId = await getActiveTabId();
  let targetTab: chrome.tabs.Tab | null = null;

  if (currentTabId !== null && typeof chrome.tabs.update === "function") {
    targetTab = await chrome.tabs.update(currentTabId, { url: rawUrl, active: true }).catch(() => null);
  }
  if (!targetTab && typeof chrome.tabs.create === "function") {
    targetTab = await chrome.tabs.create({ url: rawUrl, active: true }).catch(() => null);
  }

  const targetTabId = targetTab?.id ?? currentTabId;
  if (targetTabId === null) {
    return { ok: false, success: false, error: "Could not open website tab." };
  }

  const state = resetTabState(targetTabId);
  if (goal) {
    state.goal = goal;
    state.isActive = true;
    state.pendingGoal = true;
    state.status = "navigating";
    state.sessionStartedAt = Date.now();
    await sendToSidePanel({
      type: "STATUS_UPDATE",
      tabId: targetTabId,
      message: `Opening ${new URL(rawUrl).hostname}...`,
      ...serializeTabState(state),
    });
  }

  return { ok: true, success: true, tabId: targetTabId, url: rawUrl };
}

async function readStorageBytes(area?: chrome.storage.StorageArea): Promise<number | null> {
  if (!area || typeof area.getBytesInUse !== "function") return null;
  try {
    return await area.getBytesInUse(null);
  } catch {
    return null;
  }
}

async function queryOffscreenDiagnostics(): Promise<OffscreenDiagnostics> {
  const empty: OffscreenDiagnostics = {
    active: false,
    extractorLoaded: false,
    crossEncoderLoaded: false,
    inferenceCount: 0,
    avgInferenceMs: null,
    lastInferenceMs: null,
    memory: null,
  };
  if (typeof chrome === "undefined" || typeof chrome.offscreen?.hasDocument !== "function") {
    return empty;
  }
  const hasDoc = await chrome.offscreen.hasDocument().catch(() => false);
  if (!hasDoc) return empty;

  const reply = (await Promise.race([
    chrome.runtime
      .sendMessage({ type: "GET_OFFSCREEN_DIAGNOSTICS" } satisfies ExtMessage)
      .catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
  ])) as (OffscreenDiagnostics & { ok?: boolean }) | null;

  if (!reply?.ok) {
    return { ...empty, active: true };
  }
  return {
    active: true,
    extractorLoaded: Boolean(reply.extractorLoaded),
    crossEncoderLoaded: Boolean(reply.crossEncoderLoaded),
    inferenceCount: reply.inferenceCount ?? 0,
    avgInferenceMs: reply.avgInferenceMs ?? null,
    lastInferenceMs: reply.lastInferenceMs ?? null,
    memory: reply.memory ?? null,
  };
}

async function collectDiagnosticsSnapshot(): Promise<DiagnosticsSnapshot> {
  const activeTabId = await getActiveTabId();
  const activeState = activeTabId !== null ? tabStates.get(activeTabId) : undefined;
  const anyActiveState =
    activeState?.isActive
      ? activeState
      : Array.from(tabStates.values()).find((s) => s.isActive);

  const [state, offscreen, localBytes, sessionBytes] = await Promise.all([
    loadDiagnosticsState(),
    queryOffscreenDiagnostics(),
    readStorageBytes(typeof chrome !== "undefined" ? chrome.storage?.local : undefined),
    readStorageBytes(typeof chrome !== "undefined" ? chrome.storage?.session : undefined),
  ]);

  const sessionOn = Boolean(anyActiveState?.isActive);
  return {
    state,
    sessionOn,
    sessionCreatedAt: sessionOn ? (anyActiveState?.sessionStartedAt ?? null) : null,
    sessionGuiding: Boolean(
      anyActiveState?.isActive &&
        (anyActiveState.status === "analyzing" ||
          anyActiveState.status === "waiting" ||
          anyActiveState.status === "navigating")
    ),
    swMemory: readMemorySample(),
    offscreen,
    storageBytes: {
      local: localBytes,
      session: sessionBytes,
    },
    collectedAt: Date.now(),
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target === "sidepanel") return false;

  const msgType = (message.type || message.action) as string | undefined;
  if (!msgType) return false;

  if (
    msgType === "RANK_ELEMENTS" ||
    msgType === "EMBED_TEXTS" ||
    msgType === "GET_OFFSCREEN_DIAGNOSTICS"
  ) {
    return false;
  }

  void (async () => {
    try {
      const senderTabId = sender?.tab?.id ?? null;

      switch (msgType) {
        case "CONTENT_SCRIPT_READY": {
          const tabId =
            senderTabId ??
            (typeof message.tabId === "number" ? message.tabId : await getActiveTabId());
          if (tabId === null) {
            sendResponse({ success: false, error: "Missing tabId for CONTENT_SCRIPT_READY." });
            return;
          }
          sendResponse(await handleContentScriptReady(tabId));
          break;
        }

        case "ANALYZE_PAGE": {
          const tabId =
            senderTabId ??
            (typeof message.tabId === "number" ? message.tabId : await getActiveTabId());
          if (tabId === null) {
            sendResponse({ success: false, error: "Missing tabId for ANALYZE_PAGE." });
            return;
          }
          sendResponse(await handleAnalyzePage(tabId, message));
          break;
        }

        case "USER_CLICKED": {
          const tabId =
            senderTabId ??
            (typeof message.tabId === "number" ? message.tabId : await getActiveTabId());
          if (tabId === null) {
            sendResponse({ success: false, error: "Missing tabId for USER_CLICKED." });
            return;
          }
          sendResponse(await handleUserClicked(tabId, message, sender));
          break;
        }

        case "CHOICE_SELECTED": {
          const tabId =
            senderTabId ??
            (typeof message.tabId === "number" ? message.tabId : await getActiveTabId());
          if (tabId === null) {
            sendResponse({ success: false, error: "Missing tabId for CHOICE_SELECTED." });
            return;
          }
          const state = getOrCreateTabState(tabId);
          const elementIndex =
            typeof message.elementIndex === "number" ? message.elementIndex : null;
          const choice = (message.choice || {}) as Partial<PointFlowChoice>;
          const instruction = choice.title
            ? `Click "${choice.title}" to continue`
            : "Click the selected element to continue";
          const reason = choice.description || "";
          const confidence = choice.confidence ?? 0.8;

          state.currentElementIndex = elementIndex;
          state.currentConfidence = confidence;
          state.status = "waiting";

          if (elementIndex !== null) {
            await sendToContentScript(tabId, {
              type: "HIGHLIGHT_ELEMENT",
              elementIndex,
              instruction,
              reason,
              confidence,
            });
          }

          await sendToSidePanel({
            type: "SHOW_INSTRUCTION",
            tabId,
            instruction,
            reason,
            confidence,
          });

          sendResponse({ success: true, elementIndex });
          break;
        }

        case "ERROR": {
          const tabId =
            senderTabId ??
            (typeof message.tabId === "number" ? message.tabId : await getActiveTabId());
          if (tabId === null) {
            sendResponse({ success: false, error: "Missing tabId for ERROR." });
            return;
          }
          sendResponse(await handleContentError(tabId, message));
          break;
        }

        case "SET_GOAL":
          sendResponse(await handleSetGoal(message));
          break;

        case "STOP_NAVIGATION":
          sendResponse(await handleStopNavigation(message));
          break;

        case "AUTO_CLICK":
          sendResponse(await handleAutoClick(message));
          break;

        case "GET_STATUS":
          sendResponse(await handleGetStatus(message));
          break;

        case "GET_MODEL_SETTINGS": {
          const settings = await loadExtensionSettings();
          sendResponse({
            ok: true,
            settings: {
              engineMode: settings.engineMode,
              geminiModel: settings.geminiModel,
            },
            engineSummary: formatEngineSummary(settings),
          });
          break;
        }

        case "SAVE_MODEL_SETTINGS": {
          const settings = await saveExtensionSettings(message.settings ?? {});
          const engineSummary = formatEngineSummary(settings);
          await sendToSidePanel({
            type: "MODEL_SETTINGS_UPDATED",
            settings: {
              engineMode: settings.engineMode,
              geminiModel: settings.geminiModel,
            },
            engineSummary,
          });
          sendResponse({ ok: true, engineSummary });
          break;
        }

        case "RECOMMEND_SITES": {
          sendResponse(await handleRecommendSites(message));
          break;
        }

        case "OPEN_SITE_FOR_GUIDANCE": {
          sendResponse(await handleOpenSiteForGuidance(message));
          break;
        }

        case "GET_DIAGNOSTICS": {
          const snapshot = await collectDiagnosticsSnapshot();
          sendResponse({ ok: true, snapshot });
          break;
        }

        case "RESET_DIAGNOSTICS": {
          await resetDiagnosticsState();
          const snapshot = await collectDiagnosticsSnapshot();
          sendResponse({ ok: true, snapshot });
          break;
        }

        default:
          sendResponse({ success: false, error: `Unknown message type: ${msgType}` });
          break;
      }
    } catch (err) {
      console.error(`[PointFlow] Unhandled error processing "${msgType}":`, err);
      sendResponse({
        success: false,
        error: err instanceof Error ? err.message : "Internal background error",
      });
    }
  })();

  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  const prev = tabStates.get(tabId);
  if (prev?.isActive && prev.sessionStartedAt) {
    void recordSessionEnded(Date.now() - prev.sessionStartedAt);
  }
  tabStates.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  void (async () => {
    try {
      const state = tabStates.get(tabId);
      if (!state) return;

      if (changeInfo.status === "loading") {
        state.contentScriptReady = false;
        if (state.isActive && state.goal) {
          state.status = "navigating";
          state.currentElementIndex = null;
          state.currentConfidence = null;
          await sendToSidePanel({
            type: "PAGE_LOADING",
            tabId,
            url: changeInfo.url || tab?.url || null,
            ...serializeTabState(state),
          });
        }
      } else if (changeInfo.status === "complete") {
        await sendToSidePanel({
          type: "PAGE_LOADED",
          tabId,
          url: tab?.url || null,
          title: tab?.title || null,
          ...serializeTabState(state),
        });
        if (state.pendingGoal && state.goal && !state.contentScriptReady && isWebUrl(tab?.url)) {
          const injected = await ensureContentScriptsInjected(tabId);
          if (injected && state.pendingGoal) {
            await handleContentScriptReady(tabId);
          }
        }
      }
    } catch (err) {
      console.error(`[PointFlow] Error in tabs.onUpdated for tab ${tabId}:`, err);
    }
  })();
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  void (async () => {
    try {
      const state = getOrCreateTabState(activeInfo.tabId);
      await sendToSidePanel({
        type: "TAB_ACTIVATED",
        tabId: activeInfo.tabId,
        ...serializeTabState(state),
      });
    } catch (err) {
      console.error("[PointFlow] Error in tabs.onActivated:", err);
    }
  })();
});
