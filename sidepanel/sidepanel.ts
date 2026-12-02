import {
  computeCombinedRam,
  DIAGNOSTICS_STORAGE_KEY,
  formatBytesMb,
  formatDuration,
  formatStorageSize,
  loadDiagnosticsState,
  readMemorySample,
  type DiagnosticsSnapshot,
} from "../lib/diagnostics.js";
import {
  formatEngineSummary,
  loadExtensionSettings,
  saveExtensionSettings,
} from "../lib/settings.js";
import type { EngineMode, ExtensionSettings } from "../lib/settings.js";

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const goalInput = byId<HTMLTextAreaElement>("goal-input");
const startBtn = byId<HTMLButtonElement>("start-btn");
const stopBtn = byId<HTMLButtonElement>("stop-btn");
const autoClickBtn = byId<HTMLButtonElement>("auto-click-btn");
const newGoalBtn = byId<HTMLButtonElement>("new-goal-btn");
const retryBtn = byId<HTMLButtonElement>("retry-btn");

const goalSection = byId("goal-section");
const navigationSection = byId("navigation-section");
const completionSection = byId("completion-section");
const errorSection = byId("error-section");
const modelSettingsSection = byId("model-settings-section");
const diagnosticsSection = byId("diagnostics-section");

const diagnosticsBtn = byId<HTMLButtonElement>("diagnostics-btn");
const modelSettingsBtn = byId<HTMLButtonElement>("model-settings-btn");
const engineBadgeBtn = byId<HTMLButtonElement>("engine-badge-btn");

const currentGoalText = byId("current-goal-text");
const stepNumber = byId("step-number");
const progressFill = byId("progress-fill");
const statusText = byId("status-text");
const loadingDots = document.querySelector<HTMLElement>(".pointflow-loading-dots");
const instructionArea = byId("instruction-area");
const instructionText = byId("instruction-text");
const reasonText = byId("reason-text");
const historyList = byId("history-list");
const completionMessage = byId("completion-message");
const errorMessage = byId("error-message");
const chipButtons = document.querySelectorAll<HTMLButtonElement>(".pointflow-chip");

const modePageBtn = byId<HTMLButtonElement>("mode-page-btn");
const modeFindBtn = byId<HTMLButtonElement>("mode-find-btn");
const goalInputLabel = byId("goal-input-label");
const goalHelperText = byId("goal-helper-text");
const startBtnLabel = byId("start-btn-label");
const siteResultsArea = byId("site-results-area");
const siteResultsSource = byId("site-results-source");
const siteResultsStatus = byId("site-results-status");
const siteResultsList = byId<HTMLUListElement>("site-results-list");

type ViewName = "input" | "navigating" | "completed" | "error";
type InputMode = "page" | "find";

interface SiteCardItem {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  trustVerdict: string;
  trustBadge: string;
  source: string;
}

const PAGE_CHIPS = ["Find main service", "Download a form", "Find contact info"];
const FIND_CHIPS = [
  "Apply for BMTC bus pass",
  "File income tax return",
  "Renew driving licence",
];

const state: {
  currentView: ViewName;
  activeOverlay: "none" | "settings" | "diagnostics";
  inputMode: InputMode;
  goal: string;
  stepCount: number;
  history: { text: string; type: string }[];
} = {
  currentView: "input",
  activeOverlay: "none",
  inputMode: "page",
  goal: "",
  stepCount: 0,
  history: [],
};

const mainViews: Record<ViewName, HTMLElement> = {
  input: goalSection,
  navigating: navigationSection,
  completed: completionSection,
  error: errorSection,
};

const HISTORY_ICONS: Record<string, string> = {
  click: "pointer",
  navigate: "arrow",
  info: "i",
};

function sendRuntimeMessage<T = Record<string, unknown>>(
  payload: Record<string, unknown>,
  callback?: (res: T) => void
): void {
  if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    chrome.runtime.sendMessage(payload, (response: T) => {
      const err = chrome.runtime.lastError;
      if (!err && typeof callback === "function") {
        callback(response);
      }
    });
  }
}

function setLoadingDotsVisible(visible: boolean): void {
  if (loadingDots) {
    loadingDots.style.display = visible ? "inline-flex" : "none";
  }
}

function renderActiveSection(): void {
  const showSettings = state.activeOverlay === "settings";
  const showDiagnostics = state.activeOverlay === "diagnostics";

  modelSettingsBtn.setAttribute("aria-expanded", String(showSettings));
  diagnosticsBtn.setAttribute("aria-expanded", String(showDiagnostics));

  modelSettingsSection.hidden = !showSettings;
  modelSettingsSection.style.display = showSettings ? "flex" : "none";

  diagnosticsSection.hidden = !showDiagnostics;
  diagnosticsSection.style.display = showDiagnostics ? "flex" : "none";

  (Object.entries(mainViews) as [ViewName, HTMLElement][]).forEach(([name, section]) => {
    const isActive = state.activeOverlay === "none" && name === state.currentView;
    section.hidden = !isActive;
    section.style.display = isActive ? "flex" : "none";
  });
}

function showView(viewName: ViewName): void {
  state.currentView = viewName;
  state.activeOverlay = "none";
  stopDiagnosticsLoop();
  renderActiveSection();
}

function updateProgress(step: number): void {
  const safeStep = Math.max(0, Number(step) || 0);
  stepNumber.textContent = `Step ${safeStep}`;
  const percentage = Math.min(safeStep * 20, 100);
  progressFill.style.width = `${percentage}%`;
}

function resetNavigationUI(): void {
  state.stepCount = 0;
  state.history = [];
  historyList.replaceChildren();
  updateProgress(0);
  setLoadingDotsVisible(true);
  statusText.textContent = "Analyzing the page...";
  instructionText.textContent = "";
  reasonText.textContent = "";
  instructionArea.style.display = "none";
  autoClickBtn.style.display = "none";
}

function addHistoryEntry(text: string, type = "info"): void {
  const iconName = HISTORY_ICONS[type] ?? HISTORY_ICONS["info"] ?? "i";

  const li = document.createElement("li");
  li.className = "pointflow-history-item";

  const iconSpan = document.createElement("span");
  iconSpan.className = "pointflow-history-icon";
  iconSpan.dataset["type"] = type;
  iconSpan.textContent = iconName;
  iconSpan.setAttribute("aria-hidden", "true");

  const textSpan = document.createElement("span");
  textSpan.className = "pointflow-history-text";
  textSpan.textContent = text;

  li.append(iconSpan, textSpan);
  historyList.append(li);
  state.history.push({ text, type });
}

function updateStartButtonState(): void {
  startBtn.disabled = goalInput.value.trim().length === 0;
}

function renderSiteSuggestions(
  results: SiteCardItem[],
  sourceLabel: string,
  statusMsg?: string
): void {
  siteResultsArea.hidden = false;
  siteResultsArea.style.display = "flex";
  siteResultsSource.textContent = sourceLabel;
  siteResultsStatus.textContent = statusMsg || "";
  siteResultsList.replaceChildren();

  if (!results || results.length === 0) {
    if (!statusMsg) {
      siteResultsStatus.textContent = "No matching verified websites found.";
    }
    return;
  }

  for (const item of results) {
    const li = document.createElement("li");
    li.className = "pointflow-site-card";

    const head = document.createElement("div");
    head.className = "pointflow-site-head";

    const title = document.createElement("h4");
    title.className = "pointflow-site-title";
    title.textContent = item.title || item.domain;

    const domain = document.createElement("span");
    domain.className = "pointflow-site-domain";
    domain.textContent = item.domain;

    const snippet = document.createElement("p");
    snippet.className = "pointflow-site-snippet";
    snippet.textContent = item.snippet || item.url;

    const footer = document.createElement("div");
    footer.className = "pointflow-site-footer";

    const trust = document.createElement("span");
    trust.className = "pointflow-site-trust";
    trust.textContent = item.trustBadge || item.trustVerdict;

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "pointflow-site-open-btn";
    openBtn.textContent = "Open & Guide →";
    openBtn.addEventListener("click", () => {
      const activeGoal = goalInput.value.trim() || state.goal || item.title;
      state.goal = activeGoal;
      resetNavigationUI();
      currentGoalText.textContent = activeGoal;
      statusText.textContent = `Opening ${item.domain}...`;
      showView("navigating");
      sendRuntimeMessage({
        action: "OPEN_SITE_FOR_GUIDANCE",
        url: item.url,
        goal: activeGoal,
      });
    });

    head.append(title);
    footer.append(trust, openBtn);
    li.append(head, domain, snippet, footer);
    siteResultsList.append(li);
  }
}

function setInputMode(mode: InputMode): void {
  state.inputMode = mode;
  const isFind = mode === "find";
  modePageBtn.classList.toggle("is-active", !isFind);
  modeFindBtn.classList.toggle("is-active", isFind);
  modePageBtn.setAttribute("aria-selected", String(!isFind));
  modeFindBtn.setAttribute("aria-selected", String(isFind));

  goalInputLabel.textContent = isFind
    ? "Which website or service do you need?"
    : "What do you want to do on this website?";
  goalHelperText.textContent = isFind
    ? "Search our verified site database + live Web Search API, then open and guide."
    : "Enter a destination or task. PointFlow will guide you step by step.";
  goalInput.placeholder = isFind
    ? "e.g., Apply for a BMTC bus pass or file income tax return..."
    : "e.g., Find where to renew my license or download a tax form...";
  startBtnLabel.textContent = isFind ? "Search Websites" : "Start Navigation";

  const labels = isFind ? FIND_CHIPS : PAGE_CHIPS;
  chipButtons.forEach((chip, idx) => {
    const label = labels[idx] ?? chip.getAttribute("data-goal") ?? "";
    chip.setAttribute("data-goal", label);
    chip.textContent = label;
  });

  if (!isFind) {
    siteResultsArea.hidden = true;
    siteResultsArea.style.display = "none";
  }
}

function searchWebsites(goalText: string): void {
  const trimmedGoal = goalText.trim();
  if (!trimmedGoal) return;
  state.goal = trimmedGoal;
  siteResultsArea.hidden = false;
  siteResultsArea.style.display = "flex";
  siteResultsSource.textContent = "Searching";
  siteResultsStatus.textContent = "Checking offline site catalog & live Web Search API…";
  siteResultsList.replaceChildren();

  sendRuntimeMessage<{
    ok?: boolean;
    source?: string;
    results?: SiteCardItem[];
    warnings?: string[];
  }>({ action: "RECOMMEND_SITES", goal: trimmedGoal }, (res) => {
    const sourceBadge =
      res?.source === "local_catalog" ? "Site Catalog" : "Live Web Search";
    const statusMsg =
      (res?.warnings && res.warnings[0]) ||
      (res?.results?.length
        ? `Found ${res.results.length} verified website${res.results.length === 1 ? "" : "s"}:`
        : "No matching websites found.");
    renderSiteSuggestions(res?.results ?? [], sourceBadge, statusMsg);
  });
}

function beginNavigation(goalText: string): void {
  const trimmedGoal = goalText.trim();
  if (!trimmedGoal) return;

  if (state.inputMode === "find") {
    searchWebsites(trimmedGoal);
    return;
  }

  state.goal = trimmedGoal;
  resetNavigationUI();
  currentGoalText.textContent = trimmedGoal;
  showView("navigating");
  sendRuntimeMessage({ action: "SET_GOAL", goal: trimmedGoal });
}

modePageBtn.addEventListener("click", () => setInputMode("page"));
modeFindBtn.addEventListener("click", () => setInputMode("find"));

startBtn.addEventListener("click", () => {
  beginNavigation(goalInput.value);
});

stopBtn.addEventListener("click", () => {
  sendRuntimeMessage({ action: "STOP_NAVIGATION" });
  showView("input");
});

autoClickBtn.addEventListener("click", () => {
  sendRuntimeMessage({ action: "AUTO_CLICK" });
});

newGoalBtn.addEventListener("click", () => {
  showView("input");
  goalInput.value = "";
  updateStartButtonState();
  goalInput.focus();
});

retryBtn.addEventListener("click", () => {
  if (!state.goal) {
    showView("input");
    return;
  }
  beginNavigation(state.goal);
});

chipButtons.forEach((chip) => {
  chip.addEventListener("click", () => {
    const goal = chip.getAttribute("data-goal") || "";
    goalInput.value = goal;
    updateStartButtonState();
    goalInput.focus();
  });
});

goalInput.addEventListener("input", updateStartButtonState);

goalInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    if (!startBtn.disabled) startBtn.click();
  }
});

// ── Model & Proxy Choice Settings ────────────────────────────

function applyEngineBadge(summary: string): void {
  engineBadgeBtn.textContent = summary;
}

async function hydrateModelSettings(): Promise<void> {
  const cfg = await loadExtensionSettings();
  byId<HTMLSelectElement>("cfg-engine-mode").value = cfg.engineMode;
  const modelSelect = byId<HTMLSelectElement>("cfg-gemini-model");
  if (!Array.from(modelSelect.options).some((opt) => opt.value === cfg.geminiModel)) {
    const custom = document.createElement("option");
    custom.value = cfg.geminiModel;
    custom.textContent = cfg.geminiModel;
    modelSelect.append(custom);
  }
  modelSelect.value = cfg.geminiModel;
  applyEngineBadge(formatEngineSummary(cfg));
}

function toggleModelSettings(forceOpen?: boolean): void {
  const open = forceOpen ?? state.activeOverlay !== "settings";
  if (open) {
    stopDiagnosticsLoop();
    state.activeOverlay = "settings";
    byId("model-settings-status").textContent = "";
    void hydrateModelSettings();
  } else {
    state.activeOverlay = "none";
  }
  renderActiveSection();
}

modelSettingsBtn.addEventListener("click", () => toggleModelSettings());
engineBadgeBtn.addEventListener("click", () => toggleModelSettings(true));
byId("model-settings-close").addEventListener("click", () => toggleModelSettings(false));

byId<HTMLFormElement>("model-settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = byId("model-settings-status");
  status.textContent = "Saving…";
  const partial: Partial<ExtensionSettings> = {
    engineMode: byId<HTMLSelectElement>("cfg-engine-mode").value as EngineMode,
    geminiModel: byId<HTMLSelectElement>("cfg-gemini-model").value,
  };
  try {
    const saved = await saveExtensionSettings(partial);
    applyEngineBadge(formatEngineSummary(saved));
    sendRuntimeMessage({ type: "SAVE_MODEL_SETTINGS", settings: saved });
    status.textContent = "Saved.";
  } catch {
    status.textContent = "Could not save settings.";
  }
});

// ── Diagnostics Icon & 6 Live Metrics ────────────────────────

let latestDiagnostics: DiagnosticsSnapshot | null = null;
let diagnosticsTimerId: ReturnType<typeof setInterval> | undefined;
let diagnosticsTickCount = 0;
let diagnosticsSeq = 0;

function renderSessionTimer(snapshot: DiagnosticsSnapshot): void {
  const timerValue = byId("metric-timer-value");
  const timerDetail = byId("metric-timer-detail");
  if (snapshot.sessionOn && snapshot.sessionCreatedAt !== null) {
    timerValue.textContent = formatDuration(Date.now() - snapshot.sessionCreatedAt);
    timerDetail.textContent = snapshot.sessionGuiding ? "Active · Guiding page" : "Active · Ready";
  } else {
    timerValue.textContent = "00:00";
    timerDetail.textContent = snapshot.state.lastSessionDurationMs
      ? `Paused · Last ${formatDuration(snapshot.state.lastSessionDurationMs)}`
      : "Paused · Start navigation";
  }
}

function renderDiagnostics(snapshot: DiagnosticsSnapshot): void {
  const uiMemory = readMemorySample();
  const ram = computeCombinedRam(uiMemory, snapshot.swMemory, snapshot.offscreen.memory);
  byId("metric-ram-value").textContent =
    ram.totalBytes !== null ? formatBytesMb(ram.totalBytes) : "Unavailable";

  const ramParts: string[] = [];
  if (ram.rendererBytes !== null) ramParts.push(`UI ${formatBytesMb(ram.rendererBytes)}`);
  if (ram.swBytes !== null) ramParts.push(`SW ${formatBytesMb(ram.swBytes)}`);
  if (ramParts.length === 0) ramParts.push("Heap unavailable");
  ramParts.push(
    snapshot.offscreen.active
      ? `ONNX ${snapshot.offscreen.extractorLoaded ? "warm" : "active"}`
      : "ONNX standby"
  );
  byId("metric-ram-detail").textContent = ramParts.join(" · ");

  const api = snapshot.state.apiCalls;
  byId("metric-api-value").textContent = String(api.total);
  byId("metric-api-detail").textContent =
    `Gemini ${api.gemini} · Search ${api.search} · Trust ${api.trust}` +
    (api.failed > 0 ? ` · ${api.failed} err` : "");

  renderSessionTimer(snapshot);

  const slm = snapshot.state.slm;
  const inferences = Math.max(slm.inferences, snapshot.offscreen.inferenceCount);
  const avgMs =
    slm.inferences > 0
      ? Math.round(slm.totalInferenceMs / slm.inferences)
      : snapshot.offscreen.avgInferenceMs;
  const lastMs = slm.lastInferenceMs ?? snapshot.offscreen.lastInferenceMs;
  const modelStatus = snapshot.offscreen.crossEncoderLoaded
    ? "2 models"
    : snapshot.offscreen.extractorLoaded
      ? "1 model"
      : "ONNX idle";
  byId("metric-slm-value").textContent = avgMs !== null ? `${avgMs} ms` : "Standby";
  byId("metric-slm-detail").textContent =
    `${inferences} ${inferences === 1 ? "run" : "runs"} · ` +
    `Last ${lastMs !== undefined && lastMs !== null ? `${lastMs} ms` : "—"} · ${modelStatus}`;

  const { local, geminiFallback, stepsCompleted, lastConfidence } = snapshot.state.plans;
  const resolved = local + geminiFallback;
  byId("metric-local-value").textContent =
    resolved > 0 ? `${Math.round((local / resolved) * 100)}%` : "—";
  byId("metric-local-detail").textContent =
    resolved > 0
      ? `${local} local · ${geminiFallback} proxy`
      : "No analyses yet";

  byId("metric-dom-value").textContent = String(slm.elementsRanked);
  byId("metric-dom-detail").textContent =
    `${slm.rankRuns} ${slm.rankRuns === 1 ? "scan" : "scans"} · ` +
    `${stepsCompleted} ${stepsCompleted === 1 ? "step" : "steps"}` +
    (lastConfidence ? ` · ${lastConfidence}` : "");

  byId("diag-status-pill").textContent = snapshot.sessionOn
    ? snapshot.sessionGuiding
      ? "Guiding"
      : "Active"
    : "Paused";

  const totalStorage =
    snapshot.storageBytes.local !== null || snapshot.storageBytes.session !== null
      ? (snapshot.storageBytes.local ?? 0) + (snapshot.storageBytes.session ?? 0)
      : null;
  const timeLabel = new Date(snapshot.collectedAt).toLocaleTimeString([], { hour12: false });
  byId("diag-meta").textContent = `Storage: ${formatStorageSize(totalStorage)} · Updated ${timeLabel}`;
}

async function refreshDiagnostics(reset = false): Promise<void> {
  const seq = ++diagnosticsSeq;
  let snapshot: DiagnosticsSnapshot | null = null;
  try {
    const reply = (await chrome.runtime.sendMessage({
      type: reset ? "RESET_DIAGNOSTICS" : "GET_DIAGNOSTICS",
    })) as { ok?: boolean; snapshot?: DiagnosticsSnapshot } | undefined;
    if (reply?.ok && reply.snapshot) {
      snapshot = reply.snapshot;
    }
  } catch {
    // Fallback to direct storage snapshot if service worker is temporarily asleep
  }

  if (!snapshot) {
    const stateFallback = await loadDiagnosticsState();
    snapshot = {
      state: stateFallback,
      sessionOn: state.currentView === "navigating",
      sessionCreatedAt: null,
      sessionGuiding: state.currentView === "navigating",
      swMemory: null,
      offscreen: {
        active: false,
        extractorLoaded: false,
        crossEncoderLoaded: false,
        inferenceCount: 0,
        avgInferenceMs: null,
        lastInferenceMs: null,
        memory: null,
      },
      storageBytes: { local: null, session: null },
      collectedAt: Date.now(),
    };
  }

  if (seq !== diagnosticsSeq) return;
  latestDiagnostics = snapshot;
  renderDiagnostics(snapshot);
}

function stopDiagnosticsLoop(): void {
  if (diagnosticsTimerId !== undefined) {
    clearInterval(diagnosticsTimerId);
    diagnosticsTimerId = undefined;
  }
}

function startDiagnosticsLoop(): void {
  stopDiagnosticsLoop();
  diagnosticsTickCount = 0;
  diagnosticsTimerId = setInterval(() => {
    if (state.activeOverlay !== "diagnostics") return;
    diagnosticsTickCount += 1;
    if (latestDiagnostics) {
      renderSessionTimer(latestDiagnostics);
    }
    if (diagnosticsTickCount % 3 === 0) {
      void refreshDiagnostics();
    }
  }, 1000);
}

function toggleDiagnostics(forceOpen?: boolean): void {
  const open = forceOpen ?? state.activeOverlay !== "diagnostics";
  if (open) {
    state.activeOverlay = "diagnostics";
    renderActiveSection();
    void refreshDiagnostics();
    startDiagnosticsLoop();
  } else {
    state.activeOverlay = "none";
    stopDiagnosticsLoop();
    renderActiveSection();
  }
}

diagnosticsBtn.addEventListener("click", () => toggleDiagnostics());
byId("diagnostics-refresh").addEventListener("click", () => void refreshDiagnostics());
byId("diagnostics-reset").addEventListener("click", () => void refreshDiagnostics(true));
byId("diagnostics-close").addEventListener("click", () => toggleDiagnostics(false));
window.addEventListener("pagehide", stopDiagnosticsLoop);

// ── Background Message Listeners ─────────────────────────────

if (typeof chrome !== "undefined" && chrome.storage?.onChanged?.addListener) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[DIAGNOSTICS_STORAGE_KEY] && state.activeOverlay === "diagnostics") {
      void refreshDiagnostics();
    }
  });
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message: Record<string, unknown>) => {
    if (!message || message["target"] !== "sidepanel") return;

    const action = (message["action"] || message["type"]) as string | undefined;

    switch (action) {
      case "MODEL_SETTINGS_UPDATED": {
        if (typeof message["engineSummary"] === "string") {
          applyEngineBadge(message["engineSummary"]);
        }
        break;
      }

      case "UPDATE_STATUS":
      case "STATUS_UPDATE": {
        if (message["status"] === "analyzing") {
          setLoadingDotsVisible(true);
          statusText.textContent =
            (message["message"] as string) || "Analyzing the page...";
        } else if (message["status"] === "navigating") {
          setLoadingDotsVisible(true);
          statusText.textContent = "Navigating to the next page...";
        } else if (message["status"] === "waiting") {
          setLoadingDotsVisible(false);
          statusText.textContent =
            (message["message"] as string) || "Ready for your next step";
        } else {
          statusText.textContent =
            (message["message"] as string) ||
            (message["status"] as string) ||
            "Working...";
        }
        break;
      }

      case "SHOW_INSTRUCTION": {
        setLoadingDotsVisible(false);
        instructionText.textContent = (message["instruction"] as string) || "";
        reasonText.textContent = (message["reason"] as string) || "";
        instructionArea.style.display = "block";
        const confidence = Number(message["confidence"]);
        autoClickBtn.style.display = confidence > 0.7 ? "inline-flex" : "none";
        break;
      }

      case "ANALYSIS_RESULT": {
        setLoadingDotsVisible(false);
        const result = (message["result"] || {}) as {
          type?: string;
          result?: {
            instruction?: string;
            reason?: string;
            confidence?: number;
            message?: string;
          };
        };
        if (result.type === "single" && result.result) {
          const r = result.result;
          instructionText.textContent = r.instruction || "";
          reasonText.textContent = r.reason || "";
          instructionArea.style.display = "block";
          const conf = Number(r.confidence);
          autoClickBtn.style.display = conf > 0.7 ? "inline-flex" : "none";
          statusText.textContent = "Found a matching element!";
          addHistoryEntry(r.instruction || "Element highlighted", "click");
        } else if (result.type === "multiple") {
          statusText.textContent = "Multiple options found — please choose one on the page.";
          instructionArea.style.display = "none";
          autoClickBtn.style.display = "none";
        } else if (result.type === "none") {
          statusText.textContent =
            result.result?.message || "No matching elements found on this page.";
          instructionArea.style.display = "none";
          autoClickBtn.style.display = "none";
        }
        break;
      }

      case "NAVIGATION_COMPLETE":
      case "GOAL_COMPLETED": {
        const msg =
          (message["message"] as string) ||
          ((message["result"] as { message?: string } | undefined)?.message) ||
          "Goal completed!";
        completionMessage.textContent = msg;
        showView("completed");
        break;
      }

      case "ERROR": {
        errorMessage.textContent =
          (message["error"] as string) ||
          (message["message"] as string) ||
          "An unexpected error occurred.";
        showView("error");
        break;
      }

      case "STEP_UPDATE":
      case "STEP_COMPLETED": {
        const stepObj = (message["step"] || {}) as {
          step?: number;
          elementInfo?: { text?: string; tagName?: string };
        };
        state.stepCount =
          typeof message["currentStep"] === "number"
            ? message["currentStep"]
            : typeof stepObj.step === "number"
              ? stepObj.step
              : state.stepCount + 1;
        updateProgress(state.stepCount);
        if (stepObj.elementInfo) {
          addHistoryEntry(
            `Clicked: ${stepObj.elementInfo.text || stepObj.elementInfo.tagName || "element"}`,
            "click"
          );
        }
        break;
      }

      case "PAGE_LOADING": {
        statusText.textContent = "Loading new page...";
        instructionArea.style.display = "none";
        autoClickBtn.style.display = "none";
        addHistoryEntry("Navigated to new page", "navigate");
        break;
      }

      case "PAGE_LOADED": {
        statusText.textContent = "Analyzing the page...";
        break;
      }

      case "NAVIGATION_STOPPED": {
        showView("input");
        break;
      }

      case "SITE_SUGGESTIONS": {
        const rec = (message["recommendations"] || {}) as {
          source?: string;
          results?: SiteCardItem[];
        };
        setInputMode("find");
        showView("input");
        renderSiteSuggestions(
          rec.results ?? [],
          rec.source === "local_catalog" ? "Site Catalog" : "Live Web Search",
          (message["message"] as string) || "Choose a verified website to open and guide:"
        );
        break;
      }

      case "TAB_ACTIVATED": {
        if (message["isActive"] && typeof message["goal"] === "string") {
          state.goal = message["goal"];
          currentGoalText.textContent = message["goal"];
          state.stepCount =
            typeof message["currentStep"] === "number" ? message["currentStep"] : 0;
          updateProgress(state.stepCount);
          showView("navigating");
        }
        break;
      }

      case "ADD_HISTORY": {
        const entryText =
          (message["text"] as string) ??
          (message["entry"] as string) ??
          (message["message"] as string) ??
          "";
        const entryType =
          (message["entryType"] as string) ||
          (message["historyType"] as string) ||
          "info";
        addHistoryEntry(entryText, entryType);
        break;
      }

      default:
        break;
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  updateStartButtonState();
  void hydrateModelSettings();
  sendRuntimeMessage<{
    isActive?: boolean;
    isWebUrl?: boolean;
    goal?: string;
    currentStep?: number;
    status?: string;
    engineSummary?: string;
  }>({ action: "GET_STATUS" }, (res) => {
    if (res?.engineSummary) {
      applyEngineBadge(res.engineSummary);
    }
    if (res && res.isActive && res.goal) {
      state.goal = res.goal;
      currentGoalText.textContent = res.goal;
      state.stepCount = res.currentStep || 0;
      updateProgress(state.stepCount);
      showView("navigating");
      if (res.status === "analyzing" || res.status === "navigating") {
        setLoadingDotsVisible(true);
        statusText.textContent =
          res.status === "analyzing"
            ? "Analyzing the page..."
            : "Navigating to the next page...";
      } else {
        setLoadingDotsVisible(false);
        statusText.textContent = "Ready for your next step";
      }
    } else if (res && res.isWebUrl === false) {
      setInputMode("find");
    }
  });
  goalInput.focus();
});
