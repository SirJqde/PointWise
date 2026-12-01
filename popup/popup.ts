import { loadSession, SESSION_STORAGE_KEY } from "../lib/session-graph.js";
import { loadExtensionSettings, saveExtensionSettings } from "../lib/settings.js";
import type { SearchProviderPreference } from "../lib/settings.js";
import type { ExtMessage, GuidanceFailure, Plan, SearchResultItem, SessionGraph } from "../lib/types.js";

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const power = element<HTMLButtonElement>("power-switch");
const taskPanel = element("task-panel");
const contextPanel = element<HTMLFormElement>("context-panel");
const contextQuestion = element("context-question");
const contextAnswer = element<HTMLTextAreaElement>("context-answer");
const task = element<HTMLTextAreaElement>("task-input");
const pageMode = element<HTMLButtonElement>("page-mode");
const searchMode = element<HTMLButtonElement>("search-mode");
const start = element<HTMLButtonElement>("start-btn");
const resultsSection = element("results-section");
const resultsList = element("results-list");
const activePlanPanel = element("active-plan-panel");
const planBadge = element("plan-badge");
const planReason = element("plan-reason");
const planStepsList = element("plan-steps-list");
const planNextBtn = element<HTMLButtonElement>("plan-next-btn");
const planRescanBtn = element<HTMLButtonElement>("plan-rescan-btn");
const planStopBtn = element<HTMLButtonElement>("plan-stop-btn");
const statusRow = element("status-row");
const statusAction = element<HTMLButtonElement>("status-action");
const settingsBtn = element<HTMLButtonElement>("settings-btn");
const settingsPanel = element("settings-panel");

type Mode = "page" | "search";
type Notice = { message: string; error?: boolean; action?: { label: string; run: () => void } };
type StartMessage = Extract<ExtMessage, { type: "TOGGLE_ON" | "RESCAN" }>;

let mode: Mode = "page";
let on = false;
let busy = false;
let settingsOpen = false;
let contextRequestId: string | undefined;
let activeTab: chrome.tabs.Tab | undefined;
let activeSession: SessionGraph | null = null;
let pageNotice: Notice | undefined;
let searchNotice: Notice | undefined;
let contextNotice: Notice | undefined;
let powerNotice: Notice | undefined;
let resultCount = 0;

function normalizeUrl(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).href.replace(/#$/, "");
  } catch {
    return url.replace(/#$/, "");
  }
}

function urlsMatch(a?: string, b?: string): boolean {
  return Boolean(a && b && (a === b || normalizeUrl(a) === normalizeUrl(b)));
}

async function queryActiveWebTab(): Promise<chrome.tabs.Tab | undefined> {
  const [focused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  if (focused?.url && !focused.url.startsWith("chrome-extension://")) return focused;
  const normalActive = await chrome.tabs.query({ active: true, windowType: "normal" }).catch(() => []);
  const nonExt = normalActive.find((t) => !t.url?.startsWith("chrome-extension://"));
  if (nonExt) return nonExt;
  const allNormal = await chrome.tabs.query({ windowType: "normal" }).catch(() => []);
  return allNormal.find((t) => t.url && /^https?:\/\//i.test(t.url)) ?? focused;
}

function pageSite(): string {
  const url = activeTab?.url;
  return url && /^https?:\/\//.test(url) ? new URL(url).hostname : "";
}

function showNotice(notice?: Notice): void {
  const message = element("status-message");
  if (message.textContent !== (notice?.message ?? "")) message.textContent = notice?.message ?? "";
  statusRow.hidden = !notice;
  statusRow.dataset.error = String(Boolean(notice?.error));
  statusAction.hidden = !notice?.action;
  statusAction.textContent = notice?.action?.label ?? "";
  statusAction.onclick = notice?.action?.run ?? null;
}

function currentTabPlan(): { plan: Plan; stepIndex: number; requestId: string } | null {
  const session = activeSession;
  if (!session?.on || !session.guiding || !session.currentPlan?.steps?.length || !session.request) {
    return null;
  }
  if (session.tabId !== undefined && activeTab?.id !== undefined && session.tabId !== activeTab.id) {
    return null;
  }
  if (activeTab?.url && !urlsMatch(session.request.pageUrl, activeTab.url)) {
    return null;
  }
  return {
    plan: session.currentPlan,
    stepIndex: session.currentStepIndex ?? 0,
    requestId: session.request.id,
  };
}

function formatStepAction(action: string): string {
  if (action === "focus") return "ENTER";
  if (action === "file-upload") return "UPLOAD";
  if (action === "scroll") return "SCROLL";
  if (action === "pause") return "SENSITIVE";
  return "CLICK";
}

function renderActivePlan(): boolean {
  const active = !settingsOpen && on && !contextRequestId ? currentTabPlan() : null;
  activePlanPanel.hidden = !active;
  if (!active) {
    planStepsList.replaceChildren();
    return false;
  }

  const { plan, stepIndex, requestId } = active;
  const total = plan.steps.length;
  const boundedIndex = Math.min(stepIndex, Math.max(0, total - 1));
  const conf = plan.confidence ? plan.confidence.toUpperCase() : "READY";
  const src = plan.plannerSource === "gemini-fallback" ? "Gemini Proxy" : "Local SLM";
  planBadge.textContent = `${conf} · ${src}`;

  planReason.hidden = !plan.reason;
  planReason.textContent = plan.reason ?? "";

  planStepsList.replaceChildren();
  plan.steps.forEach((step, idx) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "panel-plan-step";
    btn.dataset.active = String(idx === boundedIndex && stepIndex < total);
    btn.dataset.done = String(idx < stepIndex);
    btn.addEventListener("click", () => {
      void chrome.runtime.sendMessage({
        type: "HIGHLIGHT_STEP",
        requestId,
        stepIndex: idx,
      } satisfies ExtMessage);
    });

    const num = document.createElement("span");
    num.className = "panel-plan-num";
    num.textContent = String(idx + 1);

    const body = document.createElement("span");
    body.textContent = step.hint;
    const meta = document.createElement("span");
    meta.className = "panel-plan-meta";
    meta.textContent = idx === boundedIndex && stepIndex < total
      ? `[${formatStepAction(step.action)}] · Highlighted on page`
      : idx < stepIndex
        ? `[${formatStepAction(step.action)}] · Completed`
        : `[${formatStepAction(step.action)}] · Click to highlight`;
    body.append(meta);

    btn.append(num, body);
    li.append(btn);
    planStepsList.append(li);
  });

  planNextBtn.disabled = busy;
  planNextBtn.textContent = stepIndex + 1 >= total ? "Next / Re-scan →" : `Highlight step ${Math.min(stepIndex + 2, total)} →`;
  planNextBtn.onclick = () => {
    void chrome.runtime.sendMessage({ type: "PLAN_NEXT_STEP", requestId } satisfies ExtMessage);
  };
  planRescanBtn.disabled = busy;
  planRescanBtn.onclick = () => {
    void startGuidance(
      activeTab?.id !== undefined
        ? { type: "RESCAN", requestId, tabId: activeTab.id }
        : { type: "RESCAN", requestId },
      "page"
    );
  };
  planStopBtn.disabled = busy;
  planStopBtn.onclick = () => {
    void chrome.runtime.sendMessage({ type: "STOP_GUIDANCE" } satisfies ExtMessage).then(() => syncFromSession());
  };
  return true;
}

function render(): void {
  const asking = on && Boolean(contextRequestId);
  power.setAttribute("aria-checked", String(on));
  settingsBtn.setAttribute("aria-expanded", String(settingsOpen));
  settingsPanel.hidden = !settingsOpen;
  element("off-panel").hidden = settingsOpen || on;
  taskPanel.hidden = settingsOpen || !on || asking;
  contextPanel.hidden = settingsOpen || !asking;
  const showingPlan = renderActivePlan();
  resultsSection.hidden = settingsOpen || taskPanel.hidden || mode !== "search" || resultCount === 0;
  pageMode.setAttribute("aria-pressed", String(mode === "page"));
  searchMode.setAttribute("aria-pressed", String(mode === "search"));

  const site = pageSite();
  element("page-context").textContent = mode === "search"
    ? "Search the web for a site that fits your task."
    : site ? `Ready to guide on ${site}` : "Open a website in this tab to start guidance.";
  element("guide-note").hidden = mode !== "page" || showingPlan;
  element("page-context").classList.toggle("ready", mode === "page" && Boolean(site));
  element<HTMLButtonElement>("enable-btn").disabled = busy || power.disabled;
  task.placeholder = mode === "search" ? "e.g. Help me find a website for bus pass"
    : "e.g. Find the search box and look up Bengaluru";
  start.textContent = busy
    ? mode === "search" ? "Searching…" : "Starting…"
    : mode === "search" ? "Find websites" : "Guide this page";
  showNotice(settingsOpen ? undefined : !on ? powerNotice : asking ? contextNotice
    : mode === "page" ? pageNotice : searchNotice);
}

function selectMode(next: Mode): void {
  if (busy) return;
  mode = next;
  task.removeAttribute("aria-invalid");
  render();
}

function recoveryNotice(failure: GuidanceFailure, requestId: string): Notice {
  return {
    message: failure.message,
    error: true,
    action: {
      label: failure.recovery === "rescan" ? "Re-scan" : "Try again",
      run: () => void startGuidance({ type: "RESCAN", requestId }, "page"),
    },
  };
}

let syncSeq = 0;

async function syncFromSession(): Promise<void> {
  const seq = ++syncSeq;
  const [session, tab] = await Promise.all([
    loadSession(),
    queryActiveWebTab(),
  ]);
  if (seq !== syncSeq) return;
  activeTab = tab;
  activeSession = session;
  if (!session?.on) {
    on = false;
    contextRequestId = undefined;
    pageNotice = undefined;
    render();
    return;
  }
  on = true;
  if (!task.value.trim() && document.activeElement !== task) {
    task.value = session.taskGoal || session.lastQuery || "";
  }
  if (session.lastResults?.length && resultItems.length === 0) {
    renderResults(session.lastResults, session.lastQuery ?? task.value);
  }
  const sameTab = session.tabId === activeTab?.id && urlsMatch(session.request?.pageUrl, activeTab?.url);
  if (sameTab && session.contextQuestion && session.contextRequestId) {
    contextRequestId = session.contextRequestId;
    contextQuestion.textContent = session.contextQuestion;
  } else {
    contextRequestId = undefined;
  }

  if (sameTab && session.guidanceFailure && session.request) {
    pageNotice = recoveryNotice(session.guidanceFailure, session.request.id);
    if (mode === "search") searchNotice = pageNotice;
  } else if (sameTab && session.guiding && session.planningStatus === "scanning") {
    pageNotice = { message: "Analysing page and building plan…" };
  } else if (sameTab && session.guiding && session.currentPlan?.steps?.length) {
    const total = session.currentPlan.steps.length;
    const stepPos = (session.currentStepIndex ?? 0) + 1;
    pageNotice = stepPos <= total
      ? { message: `Guiding Step ${stepPos} of ${total} — highlighted on page.` }
      : { message: "Visible steps complete. Click Re-scan if the page updated." };
    searchNotice = undefined;
  } else if (!session.guiding && pageNotice && !pageNotice.error) {
    pageNotice = undefined;
  }
  render();
}

async function initialize(): Promise<void> {
  await syncFromSession();
  if (typeof chrome?.storage?.onChanged?.addListener === "function") {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "session" && changes[SESSION_STORAGE_KEY]) {
        void syncFromSession();
      }
    });
  }
  if (typeof chrome?.tabs?.onActivated?.addListener === "function") {
    chrome.tabs.onActivated.addListener(() => {
      void syncFromSession();
    });
  }
  if (typeof chrome?.tabs?.onUpdated?.addListener === "function") {
    chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
      if (tab.active && (changeInfo.status || changeInfo.url)) {
        void syncFromSession();
      }
    });
  }
}

function setBusy(value: boolean): void {
  busy = value;
  for (const button of [power, pageMode, searchMode, start, statusAction]) button.disabled = value;
  task.readOnly = value;
  render();
}

function taskNotice(origin: Mode, notice?: Notice): void {
  if (origin === "page") pageNotice = notice;
  else searchNotice = notice;
  render();
}

element("enable-btn").addEventListener("click", () => power.click());
power.addEventListener("click", async () => {
  if (busy || power.disabled) return;
  power.disabled = true;
  element<HTMLButtonElement>("enable-btn").disabled = true;
  const targetOn = !on;
  try {
    const response = await chrome.runtime.sendMessage({
      type: targetOn ? "ENABLE_SEARCH" : "TOGGLE_OFF",
    } satisfies ExtMessage);
    if (!response?.ok) throw new Error();
    on = targetOn;
    powerNotice = undefined;
    if (!on) {
      contextRequestId = undefined;
      resultCount = 0;
      resultsList.replaceChildren();
      pageNotice = undefined;
      searchNotice = undefined;
      mode = "page";
    }
    render();
    if (on) task.focus();
  } catch {
    const notice = { message: "Could not change PointWise power. Try again.", error: true };
    powerNotice = notice;
    if (contextRequestId) contextNotice = notice;
    if (on) taskNotice(mode, notice);
    else render();
  } finally {
    power.disabled = false;
    render();
  }
});

pageMode.addEventListener("click", () => selectMode("page"));
searchMode.addEventListener("click", () => selectMode("search"));

element("task-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!on || busy) return;
  const taskGoal = task.value.trim();
  if (!taskGoal) {
    task.setAttribute("aria-invalid", "true");
    taskNotice(mode, { message: "Enter what you want to do.", error: true });
    task.focus();
    return;
  }
  if (mode === "search") {
    // Extra step for search mode: find and verify candidate websites, then trigger the identical guidance flow
    void findWebsites(taskGoal);
  } else if (!pageSite()) {
    taskNotice("page", {
      message: "Open a website first, or find one for this task.",
      action: { label: "Find a website", run: () => selectMode("search") },
    });
  } else {
    void startTaskFlow(taskGoal, "page");
  }
});

task.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  element<HTMLFormElement>("task-form").requestSubmit();
});
task.addEventListener("input", () => {
  task.removeAttribute("aria-invalid");
  taskNotice(mode);
});

async function findWebsites(taskGoal: string): Promise<void> {
  resultCount = 0;
  resultsList.replaceChildren();
  taskNotice("search");
  setBusy(true);
  try {
    const reply = (await chrome.runtime.sendMessage({
      type: "RECOMMEND_SITES",
      goal: taskGoal,
    } satisfies ExtMessage)) as
      | { ok: true; results: SearchResultItem[]; recommendation?: { warnings?: string[] } }
      | { error?: string }
      | undefined;

    if (!reply || !("ok" in reply) || !reply.ok) {
      throw new Error(reply && "error" in reply ? reply.error : undefined);
    }

    if (reply.results.length) renderResults(reply.results, taskGoal);
    else {
      taskNotice("search", {
        message:
          reply.recommendation?.warnings?.[0] ??
          "No verified sites found. Try different keywords.",
      });
    }
  } catch {
    taskNotice("search", { message: "Search couldn’t finish. Try again.", error: true });
  } finally {
    setBusy(false);
  }
}

const sort = element<HTMLSelectElement>("result-sort");
const more = element<HTMLButtonElement>("more-results");
let resultItems: SearchResultItem[] = [];
let resultTask = "";
let expanded = false;

sort.addEventListener("change", drawResults);
more.addEventListener("click", () => {
  expanded = !expanded;
  drawResults();
});

function renderResults(items: SearchResultItem[], taskGoal: string): void {
  resultItems = items;
  resultTask = taskGoal;
  expanded = false;
  drawResults();
}

function drawResults(): void {
  const items = [...resultItems].sort((a, b) => sort.value === "name"
    ? (a.title || a.domain).localeCompare(b.title || b.domain)
    : b.keywordScore - a.keywordScore);
  more.hidden = items.length <= 3;
  more.setAttribute("aria-expanded", String(expanded));
  const remaining = items.length - 3;
  more.textContent = expanded ? "Show fewer websites ⌃" :
    `Show ${remaining} more ${remaining === 1 ? "website" : "websites"} ﹀`;
  resultsList.replaceChildren();
  resultCount = items.length;
  element("results-heading").textContent = resultCount === 1 ? "1 website" : `${resultCount} websites`;

  for (const item of expanded ? items : items.slice(0, 3)) {
    const row = document.createElement("li");
    const link = document.createElement("button");
    link.type = "button";
    link.className = "result-link";
    link.title = item.url;
    link.addEventListener("click", () => {
      const activeGoal = task.value.trim() || resultTask || "Complete my task on this site";
      void startTaskFlow(activeGoal, "search", item.url);
    });

    const details = [
      ["result-name", item.title || item.domain || item.url],
      ["result-domain", item.domain],
      ["result-relevance", `${item.keywordScore}% match`],
      ["result-verification", item.trustBadge ?? ""],
      ["result-description", item.snippet?.trim() ||
        (item.matchedKeywords?.length ? `Matches ${item.matchedKeywords.slice(0, 3).join(", ")}.` : "")],
    ];
    for (const [className, value] of details) {
      if (!className || !value) continue;
      const line = document.createElement("span");
      line.className = className;
      line.textContent = value;
      link.append(line);
    }
    row.append(link);
    resultsList.append(row);
  }
}

function startTaskFlow(taskGoal: string, origin: Mode, targetUrl?: string): Promise<void> {
  const tabPatch = activeTab?.id !== undefined ? { tabId: activeTab.id } : {};
  return startGuidance(
    targetUrl
      ? { type: "TOGGLE_ON", taskGoal, targetUrl, ...tabPatch }
      : { type: "TOGGLE_ON", taskGoal, ...tabPatch },
    origin
  );
}

async function startGuidance(message: StartMessage, origin: Mode): Promise<void> {
  if (!on || busy) return;
  setBusy(true);
  try {
    const response = await chrome.runtime.sendMessage(message);
    if (response?.ok) {
      await syncFromSession();
      if (!currentTabPlan() && activeSession?.planningStatus !== "error") {
        taskNotice(origin, {
          message: message.type === "TOGGLE_ON" && message.targetUrl
            ? "Opening website and building plan…"
            : "Scanning page and building plan…",
        });
      }
    } else {
      throw new Error(response?.error ?? "The page changed. Start guidance again.");
    }
  } catch (error) {
    taskNotice(origin, {
      message: error instanceof Error && error.message ? error.message : "Could not start guidance.",
      error: true,
      action: { label: "Try again", run: () => void startGuidance(message, origin) },
    });
  } finally {
    setBusy(false);
  }
}

contextPanel.addEventListener("submit", (event) => {
  event.preventDefault();
  void submitContext(false);
});
element("context-skip").addEventListener("click", () => void submitContext(true));
contextAnswer.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  contextPanel.requestSubmit();
});

async function submitContext(skip: boolean): Promise<void> {
  if (!contextRequestId || busy) return;
  const answer = skip ? "" : contextAnswer.value.trim();
  if (!skip && !answer) {
    contextAnswer.setAttribute("aria-invalid", "true");
    contextAnswer.focus();
    return;
  }
  contextAnswer.removeAttribute("aria-invalid");
  setBusy(true);
  try {
    const response = await chrome.runtime.sendMessage({
      type: "CONTEXT_SUBMITTED", answer, requestId: contextRequestId,
    } satisfies ExtMessage);
    if (response?.ok) {
      contextRequestId = undefined;
      contextAnswer.value = "";
      contextNotice = undefined;
      pageNotice = { message: "Updating plan with your details…" };
      await syncFromSession();
    } else if (response?.skipped) {
      contextRequestId = undefined;
      pageNotice = { message: "The page changed. Start guidance again." };
    } else throw new Error();
  } catch {
    contextNotice = { message: "Could not send your answer. Try again.", error: true };
  } finally {
    setBusy(false);
  }
}

async function hydrateSettingsForm(): Promise<void> {
  const cfg = await loadExtensionSettings();
  element<HTMLSelectElement>("cfg-search-provider").value = cfg.searchProvider;
  element<HTMLInputElement>("cfg-search-key").value = cfg.searchApiKey;
  element<HTMLInputElement>("cfg-search-proxy").value = cfg.searchProxyUrl;
  element<HTMLInputElement>("cfg-prefer-web").checked = cfg.preferWebSearchApi;
  element<HTMLInputElement>("cfg-gsb-key").value = cfg.gsbApiKey;
  element<HTMLInputElement>("cfg-opr-key").value = cfg.oprApiKey;
  element<HTMLInputElement>("cfg-gemini-fallback").checked = cfg.enableGeminiFallback;
  element<HTMLInputElement>("cfg-ai-proxy").value = cfg.aiProxyUrl;
  element<HTMLInputElement>("cfg-gemini-model").value = cfg.geminiModel;
  const verifyInput = element<HTMLInputElement>("verify-url-input");
  if (!verifyInput.value && activeTab?.url && /^https?:\/\//i.test(activeTab.url)) {
    verifyInput.value = activeTab.url;
  }
}

settingsBtn.addEventListener("click", () => {
  settingsOpen = !settingsOpen;
  element("settings-status").textContent = "";
  element("verify-url-status").textContent = "";
  if (settingsOpen) void hydrateSettingsForm();
  render();
});

element("settings-close").addEventListener("click", () => {
  settingsOpen = false;
  render();
});

element<HTMLFormElement>("settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = element("settings-status");
  status.textContent = "Saving…";
  try {
    await saveExtensionSettings({
      searchProvider: element<HTMLSelectElement>("cfg-search-provider").value as SearchProviderPreference,
      searchApiKey: element<HTMLInputElement>("cfg-search-key").value,
      searchProxyUrl: element<HTMLInputElement>("cfg-search-proxy").value,
      preferWebSearchApi: element<HTMLInputElement>("cfg-prefer-web").checked,
      gsbApiKey: element<HTMLInputElement>("cfg-gsb-key").value,
      oprApiKey: element<HTMLInputElement>("cfg-opr-key").value,
      enableGeminiFallback: element<HTMLInputElement>("cfg-gemini-fallback").checked,
      aiProxyUrl: element<HTMLInputElement>("cfg-ai-proxy").value,
      geminiModel: element<HTMLInputElement>("cfg-gemini-model").value,
    });
    status.textContent = "Saved.";
  } catch {
    status.textContent = "Could not save.";
  }
});

element("verify-url-btn").addEventListener("click", async () => {
  const url = element<HTMLInputElement>("verify-url-input").value.trim();
  const out = element("verify-url-status");
  if (!url) {
    out.textContent = "Enter a URL to verify.";
    return;
  }
  out.textContent = "Verifying…";
  try {
    const reply = (await chrome.runtime.sendMessage({
      type: "VERIFY_DOMAIN",
      url,
    } satisfies ExtMessage)) as
      | { ok: true; trust?: { verdict: string; reason: string; domain: string } }
      | undefined;
    if (reply?.ok && reply.trust) {
      out.textContent = `${reply.trust.verdict} (${reply.trust.domain}): ${reply.trust.reason}`;
    } else {
      out.textContent = "Verification failed.";
    }
  } catch {
    out.textContent = "Verification unavailable.";
  }
});

power.disabled = true;
render();
void initialize().catch(() => {
  powerNotice = { message: "Could not load PointWise. Reopen the popup to try again.", error: true };
}).finally(() => {
  power.disabled = false;
  render();
  if (contextRequestId) contextAnswer.focus();
});
