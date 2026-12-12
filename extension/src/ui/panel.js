import { SESSION_STATES, UI_MODES } from "../contracts/messages.js";
import { createUiBridge } from "./bridge-client.js";

const PRIMARY_BTN = "pw-btn pw-btn-primary";
const ACTION_LABELS = {
  click: "Click",
  input: "Type into",
  select: "Choose in",
  navigate_back: "Go back using",
  read: "Review"
};
const SENSITIVITY_MESSAGES = {
  captcha: {
    title: "Manual check · CAPTCHA",
    body: "Complete the human verification check yourself on the website."
  },
  otp: {
    title: "Manual privacy step · OTP",
    body: "Enter your one-time verification code directly on the website. PointWise never reads or types it."
  },
  payment: {
    title: "Manual privacy step · Payment",
    body: "Enter your payment details yourself on the official portal."
  },
  legal: {
    title: "Manual review · Declaration",
    body: "Read the terms or declaration carefully and confirm it yourself."
  },
  sensitive: {
    title: "Manual privacy step · Sensitive field",
    body: "Enter sensitive personal information directly on the website."
  }
};

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function button(id, label, style = "pw-btn") {
  return `<button type="button" id="${id}" class="${style}">${label}</button>`;
}

const resetBtn = (label) => button("pw-reset-btn", label);

const PROVIDER_LABELS = {
  "primary-processing": "Running the browser model…",
  "primary-ready": "Primary model ready.",
  "lm-studio-processing": "Waiting for LM Studio…",
  "lm-studio-ready": "LM Studio connected.",
  switching: "Using the browser SLM for this request…",
  unavailable: "Local inference unavailable. Ready to retry."
};

export function busyLabelFor(state) {
  if (!state) return "Connecting to PointWise…";
  if (["primary-processing", "lm-studio-processing", "switching"].includes(state.providerStatus)) {
    return PROVIDER_LABELS[state.providerStatus];
  }
  switch (state.status) {
    case SESSION_STATES.SELECTING_SITE:
      return "Opening official portal and building plan…";
    case SESSION_STATES.PLANNING:
      return "Building your step-by-step plan…";
    case SESSION_STATES.GUIDING:
      return "Scanning page for your next step…";
    case SESSION_STATES.OFF_TRACK_ON_SITE:
      return "Finding the best way back to your task…";
    case SESSION_STATES.CLARIFYING:
      return "Processing your details…";
    default:
      return "Preparing your guidance…";
  }
}

function examples(mode) {
  const prompts =
    mode === UI_MODES.CURRENT_SITE
      ? ["Find the application form", "Check my application status"]
      : ["Apply for a student bus pass", "Renew my driving licence", "Find an income certificate"];
  return `<section class="pw-examples">
    <h3>Try a task</h3>
    ${prompts
      .map(
        (prompt) =>
          `<button type="button" class="pw-example" data-example="${escapeHtml(prompt)}">
            <span>${escapeHtml(prompt)}</span>
            <span aria-hidden="true">&rarr;</span>
          </button>`
      )
      .join("")}
  </section>`;
}

function clarifications(state) {
  if (!state.clarifyingQuestions.length && state.busy) return "";

  const fields = state.clarifyingQuestions.length
    ? state.clarifyingQuestions
        .map((question, index) => {
          const chips = (question.options || [])
            .map(
              (option) =>
                `<button type="button" class="pw-chip" aria-pressed="false" data-opt="${escapeHtml(option)}">${escapeHtml(option)}</button>`
            )
            .join("");
          return `<div class="pw-field">
            <label for="pw-answer-${index}">${escapeHtml(question.prompt)}</label>
            ${chips ? `<div class="pw-chips">${chips}</div>` : ""}
            <input id="pw-answer-${index}" data-qinput="${escapeHtml(question.id)}" type="text" placeholder="Type your answer" required />
          </div>`;
        })
        .join("")
    : `<div class="pw-field">
        <label for="pw-answer-free">Please share a bit more detail</label>
        <input id="pw-answer-free" data-qinput="__free__" type="text" placeholder="e.g. City, state, or document type" required />
      </div>`;

  return `<form id="pw-clarifications" class="pw-card">
    <h3>A few details first</h3>
    ${fields}
    <div class="pw-row-actions">
      <button id="pw-clarify-submit" class="${PRIMARY_BTN}" type="submit">Continue</button>
      ${resetBtn("Cancel")}
    </div>
  </form>`;
}

function siteList(state) {
  const sites = state.candidateSites
    .map((site) => {
      const badgeClass = site.verifiedLive ? "pw-badge-gov" : "pw-badge-wine";
      const badgeText = site.verifiedLive ? "Verified live" : "Official domain";
      const metaParts = [site.state, site.category].filter(Boolean);
      const description = site.reason && site.description && site.reason !== site.description
        ? `${site.reason} — ${site.description}`
        : site.reason || site.description || "";
      return `<button type="button" class="pw-site-item" data-site-id="${escapeHtml(site.id)}">
        <span class="pw-card-head">
          <strong class="pw-site-name">${escapeHtml(site.name)}</strong>
          <span class="pw-badge ${badgeClass}">${badgeText}</span>
        </span>
        <span class="pw-site-url">${escapeHtml(site.url)}</span>
        ${metaParts.length ? `<span class="pw-site-meta">${escapeHtml(metaParts.join(" · "))}</span>` : ""}
        ${description ? `<span class="pw-site-desc">${escapeHtml(description)}</span>` : ""}
      </button>`;
    })
    .join("");

  return `<section class="pw-card">
    <div class="pw-card-head">
      <h3>Choose an official website</h3>
      ${button("pw-reset-btn", "Reset", "pw-link-btn")}
    </div>
    <div class="pw-site-list">
      ${sites || "<p>No matching portals found. Try describing your service or state differently.</p>"}
    </div>
  </section>`;
}

function planPreview(state) {
  const plan = state.plan;
  const items = (plan?.steps || [])
    .map(
      (step) =>
        `<li>
          <div><strong>${escapeHtml(step.title)}</strong></div>
          ${step.description ? `<p class="pw-step-desc">${escapeHtml(step.description)}</p>` : ""}
        </li>`
    )
    .join("");

  const siteBadge = state.selectedSite?.domain || state.selectedSite?.name;

  return `<section class="pw-card">
    <div class="pw-card-head">
      <h3>${escapeHtml(plan?.title || "Your plan")}</h3>
      ${siteBadge ? `<span class="pw-badge pw-badge-wine">${escapeHtml(siteBadge)}</span>` : ""}
    </div>
    ${plan?.summary ? `<p>${escapeHtml(plan.summary)}</p>` : ""}
    <ol class="pw-steps">${items}</ol>
    <div class="pw-row-actions">
      ${button("pw-confirm-plan", "Confirm &amp; start", PRIMARY_BTN)}
      ${button("pw-cancel-plan", "Cancel")}
    </div>
  </section>`;
}

export function privacyBannerFor(sensitivity) {
  if (!sensitivity || sensitivity === "normal") return "";
  const copy = SENSITIVITY_MESSAGES[sensitivity] || SENSITIVITY_MESSAGES.sensitive;
  return `<div class="pw-banner pw-banner-privacy" role="note">
    <strong>${escapeHtml(copy.title)}</strong>
    <span>${escapeHtml(copy.body)}</span>
  </div>`;
}

function guideView(state) {
  const recovery = state.status === SESSION_STATES.OFF_TRACK_ON_SITE;
  const steps = state.plan?.steps || [];
  const current = steps.length ? Math.min(Math.max(0, state.currentStepIndex), steps.length - 1) : 0;
  const guide = state.currentGuide;
  const actionWord = ACTION_LABELS[guide?.actionType] || "Follow";

  const checklist = steps
    .map((step, index) => {
      const cls = index === current ? "pw-step-active" : index < current ? "pw-step-done" : "";
      const aria = index === current ? ' aria-current="step"' : "";
      const desc = index === current && step.description ? `<p class="pw-step-desc">${escapeHtml(step.description)}</p>` : "";
      return `<li class="${cls}"${aria}><div>${escapeHtml(step.title)}</div>${desc}</li>`;
    })
    .join("");

  const targetBlock = guide?.targetLabel
    ? `<div class="pw-target-row">
        <span>${escapeHtml(actionWord)}:</span>
        <span class="pw-target-pill">${escapeHtml(guide.targetLabel)}</span>
      </div>`
    : guide
      ? `<p class="pw-privacy-hint">Inspect the page and follow the guidance above, then continue.</p>`
      : "";

  const headerBadge = recovery
    ? `<span class="pw-badge pw-badge-warn">Off track</span>`
    : steps.length
      ? `<span class="pw-badge pw-badge-wine">Step ${current + 1} of ${steps.length}</span>`
      : "";

  return `<section class="pw-card ${recovery ? "pw-card-warn" : ""}">
    <div class="pw-card-head">
      <h3>${recovery ? "Return to your task" : "Your next step"}</h3>
      ${headerBadge}
    </div>
    ${
      !recovery && steps.length
        ? `<progress class="pw-progress" value="${current + 1}" max="${steps.length}" aria-label="Step ${current + 1} of ${steps.length}"></progress>`
        : ""
    }
    ${
      recovery
        ? `<div class="pw-banner pw-banner-privacy">
            <strong>${escapeHtml(state.recovery?.offTrackReason || "You moved away from the planned path.")}</strong>
            ${state.recovery?.lastValidTitle ? `<span>Goal: return to ${escapeHtml(state.recovery.lastValidTitle)}</span>` : ""}
          </div>`
        : ""
    }
    ${
      guide?.instruction || guide?.targetLabel
        ? `<div class="pw-guide-callout">
            ${guide?.instruction ? `<p class="pw-guide-instruction">${escapeHtml(guide.instruction)}</p>` : ""}
            ${targetBlock}
          </div>`
        : `<p class="pw-privacy-hint">Analyzing the active page for your next step…</p>`
    }
    ${privacyBannerFor(guide?.sensitivity)}
    <div class="pw-row-actions">
      ${button("pw-rescan-btn", "Next step", PRIMARY_BTN)}
      ${resetBtn("Stop task")}
    </div>
  </section>
  ${
    steps.length
      ? `<section class="pw-card">
          <div class="pw-card-head">
            <h3>Task checklist</h3>
            ${state.selectedSite?.domain ? `<span class="pw-badge">${escapeHtml(state.selectedSite.domain)}</span>` : ""}
          </div>
          <ol class="pw-steps">${checklist}</ol>
        </section>`
      : ""
  }`;
}

function awayView(state) {
  const steps = state.plan?.steps || [];
  const stepLabel = steps.length ? `Step ${Math.min(state.currentStepIndex + 1, steps.length)} of ${steps.length}` : "";
  const portalName = state.selectedSite?.name || state.recovery?.lastValidTitle || "";

  return `<section class="pw-card pw-card-warn">
    <div class="pw-card-head">
      <h3>Task paused · progress saved</h3>
      ${stepLabel ? `<span class="pw-badge pw-badge-warn">${stepLabel}</span>` : ""}
    </div>
    <p>${escapeHtml(state.recovery?.offTrackReason || "You navigated away from the official page. Your progress is saved in memory.")}</p>
    ${
      state.plan?.title || portalName
        ? `<div class="pw-guide-callout">
            ${state.plan?.title ? `<p class="pw-guide-instruction">${escapeHtml(state.plan.title)}</p>` : ""}
            ${portalName ? `<p class="pw-privacy-hint">Portal: ${escapeHtml(portalName)}</p>` : ""}
          </div>`
        : ""
    }
    <div class="pw-row-actions">
      ${button("pw-return-btn", "Return to Official Page", PRIMARY_BTN)}
      ${resetBtn("Cancel")}
    </div>
  </section>`;
}

function completedView(state) {
  return `<section class="pw-card pw-card-success">
    <div class="pw-card-head">
      <h3>Task complete</h3>
      <span class="pw-badge pw-badge-gov">Finished</span>
    </div>
    ${
      state.plan?.title
        ? `<p>You have completed <strong>${escapeHtml(state.plan.title)}</strong>${state.selectedSite?.name ? ` on ${escapeHtml(state.selectedSite.name)}` : ""}.</p>`
        : `<p>All guided steps are complete. Start a new task anytime or close PointWise.</p>`
    }
    <div class="pw-row-actions">
      ${button("pw-new-task-btn", "New Task", PRIMARY_BTN)}
      ${button("pw-close-ext-btn", "Close Extension")}
    </div>
  </section>`;
}

export function stageView(state) {
  if (!state.enabled) return "";
  switch (state.status) {
    case SESSION_STATES.IDLE:
      return state.busy ? "" : examples(state.mode);
    case SESSION_STATES.CLARIFYING:
      return clarifications(state);
    case SESSION_STATES.SELECTING_SITE:
      return siteList(state);
    case SESSION_STATES.PLANNING:
      return state.busy
        ? ""
        : `<section class="pw-card">
            <h3>Planning steps</h3>
            <p>Preparing your step-by-step plan.</p>
            <div class="pw-row-actions">${resetBtn("Cancel")}</div>
          </section>`;
    case SESSION_STATES.CONFIRMING_PLAN:
      return planPreview(state);
    case SESSION_STATES.GUIDING:
    case SESSION_STATES.OFF_TRACK_ON_SITE:
      return guideView(state);
    case SESSION_STATES.AWAY_FROM_SITE:
      return awayView(state);
    case SESSION_STATES.COMPLETED:
      return completedView(state);
    case SESSION_STATES.ERROR:
      return `<div class="pw-row-actions">${resetBtn("Start over")}</div>`;
    default:
      return "";
  }
}

export function initPanel({ doc = globalThis.document, win = globalThis.window, bridgeClient = createUiBridge() } = {}) {
  const bridge = bridgeClient;
  const byId = (id) => doc.getElementById(id);

  const stage = byId("pw-stage");
  const query = byId("pw-query-input");
  const querySubmit = byId("pw-query-submit");
  const toggle = byId("pw-enable-toggle");
  const enableLabel = byId("pw-enable-label");
  const tabs = [byId("tab-current"), byId("tab-search")];
  const drawer = byId("pw-settings-drawer");
  const settingsButton = byId("pw-settings-btn");
  const settingsForm = byId("pw-settings-form");
  const provider = byId("pw-provider-select");
  const apiKey = byId("pw-apikey-input");
  const apiKeyStatus = byId("pw-apikey-status");
  const model = byId("pw-model-input");
  const endpoint = byId("pw-endpoint-input");
  const saveButton = byId("pw-settings-save");
  const busyRow = byId("pw-busy");
  const busyText = byId("pw-busy-text");
  const errorBanner = byId("pw-error");
  const errorText = byId("pw-error-text");
  const errorSettingsBtn = byId("pw-error-settings-btn");
  const retryButton = byId("pw-error-retry-btn");
  const lmNumberFields = [
    ["lmStudioMaxTokens", byId("pw-lm-output-tokens"), 512, 1],
    ["lmStudioContextTokens", byId("pw-lm-context-tokens"), 4096, 1],
    ["lmStudioHealthTimeoutMs", byId("pw-lm-health-timeout"), 4000, 1000],
    ["lmStudioTimeoutMs", byId("pw-lm-timeout"), 60000, 1000],
    ["lmStudioMaxRetries", byId("pw-lm-retries"), 1, 1],
    ["lmStudioCooldownMs", byId("pw-lm-cooldown"), 15000, 1000]
  ];
  const lmClearToken = byId("pw-lm-clear-token");

  let snapshot = null;
  let pending = false;
  let renderedStage = "";

  function showError(message) {
    const text = message || "";
    errorText.textContent = text;
    errorBanner.classList.toggle("hidden", !text);
    const needsSettings = /api key|settings|slm/i.test(text);
    errorSettingsBtn.classList.toggle("hidden", !text || !needsSettings);
    retryButton.classList.toggle("hidden", !text || !snapshot?.query);
  }

  function updateControls() {
    const locked = !snapshot || pending || snapshot.busy;
    const taskLocked = locked || !snapshot.enabled;
    toggle.disabled = !snapshot || pending;
    settingsButton.disabled = !snapshot;
    tabs.forEach((tab) => {
      tab.disabled = taskLocked;
    });
    query.disabled = taskLocked;
    querySubmit.disabled = taskLocked;
    saveButton.disabled = locked;
    retryButton.disabled = taskLocked;
    busyRow.classList.toggle(
      "hidden",
      !(pending || (snapshot?.enabled && (snapshot.busy || snapshot.status === SESSION_STATES.PLANNING)))
    );
    busyText.textContent = busyLabelFor(snapshot);
    doc.body.dataset.busy = String(Boolean(snapshot?.busy || pending));

    stage.querySelectorAll("button, input, textarea, select").forEach((control) => {
      control.disabled = control.id === "pw-reconnect-btn" ? pending : taskLocked;
    });
  }

  function render(state) {
    const newTask = Boolean(snapshot) && snapshot.query !== state.query;
    if (!snapshot || snapshot.query !== state.query) {
      query.value = state.query || "";
    }
    snapshot = state;

    doc.body.dataset.status = state.status;
    doc.body.dataset.enabled = String(state.enabled);

    toggle.checked = state.enabled;
    enableLabel.textContent = state.enabled ? "On" : "Off";
    byId("pw-off-banner").classList.toggle("hidden", state.enabled);
    byId("pw-off-detail").textContent = "Switch it on above to get step-by-step guidance.";
    byId("pw-tabs").classList.toggle("hidden", !state.enabled);
    byId("pw-mode-panel").classList.toggle("hidden", !state.enabled);
    byId("pw-footer").classList.toggle("hidden", !state.enabled);

    apiKeyStatus.textContent = state.settingsMeta?.hasApiKey ? "(saved)" : "(not set)";
    byId("pw-provider-status").textContent = PROVIDER_LABELS[state.providerStatus] || "";

    for (const tab of tabs) {
      const selected = state.mode === tab.dataset.mode;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected) {
        byId("pw-mode-panel").setAttribute("aria-labelledby", tab.id);
      }
    }

    const sitePill = byId("pw-site-pill");
    sitePill.classList.toggle("hidden", state.mode !== UI_MODES.CURRENT_SITE);
    const host = state.activeTab?.hostname || "";
    const official = Boolean(state.activeTab?.isOfficialGov);
    const badgeClass = official ? "pw-badge-gov" : host ? "pw-badge-warn" : "";
    const badgeLabel = official ? "Official .gov.in" : host ? "Not verified" : "No page";
    sitePill.innerHTML = `<span class="pw-site-host" title="${escapeHtml(state.activeTab?.title || "")}">${escapeHtml(host || "No active webpage")}</span>
      <span class="pw-badge ${badgeClass}">${badgeLabel}</span>`;

    showError(
      !state.enabled
        ? ""
        : state.error || (state.status === SESSION_STATES.ERROR ? "Something went wrong. Please try again." : "")
    );

    const html = stageView(state);
    if (html !== renderedStage || newTask) {
      stage.innerHTML = html;
      renderedStage = html;
    }

    updateControls();
  }

  async function command(action) {
    if (pending) return false;
    pending = true;
    updateControls();
    try {
      const state = await action();
      render(state);
      return !state.error;
    } catch (error) {
      showError(error.message || String(error));
      return false;
    } finally {
      pending = false;
      updateControls();
    }
  }

  function submitQuery(event) {
    event.preventDefault();
    if (query.disabled) return;
    const text = query.value.trim();
    if (!text) {
      query.setCustomValidity("Enter a task to get started.");
      query.reportValidity();
      return;
    }
    command(() => bridge.submitQuery(text));
  }

  query.addEventListener("input", () => query.setCustomValidity(""));
  byId("pw-query-form").addEventListener("submit", submitQuery);
  query.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      submitQuery(event);
    }
  });

  toggle.addEventListener("change", () => {
    if (!snapshot) return;
    const enabled = toggle.checked;
    toggle.checked = snapshot.enabled;
    command(() => bridge.setEnabled(enabled));
  });

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => command(() => bridge.setMode(tab.dataset.mode)));
    tab.addEventListener("keydown", async (event) => {
      const targets = { ArrowLeft: 1 - index, ArrowRight: 1 - index, Home: 0, End: 1 };
      const next = tabs[targets[event.key]];
      if (!next) return;
      event.preventDefault();
      if (await command(() => bridge.setMode(next.dataset.mode))) next.focus();
    });
  });

  function defaultModelFor(providerId) {
    if (providerId === "groq") return "llama-3.3-70b-versatile";
    if (providerId === "gemini") return "gemini-3.8-flash";
    return providerId === "slm-local" ? "local-slm" : "";
  }

  const usesLmStudio = () => provider.value === "auto" || provider.value === "lm-studio";

  function displayProviderFields() {
    const isRemote = provider.value === "groq" || provider.value === "gemini";
    const isLmStudio = usesLmStudio();
    byId("pw-apikey-wrap").classList.toggle("hidden", !isRemote && !isLmStudio);
    byId("pw-endpoint-wrap").classList.toggle("hidden", isRemote);
    byId("pw-lm-options").classList.toggle("hidden", !isLmStudio);
    byId("pw-apikey-label").textContent = isLmStudio ? "LM Studio API token (optional)" :
      provider.value === "groq" ? "Groq API key" : "Gemini API key";
    byId("pw-endpoint-label").textContent = isLmStudio ? "LM Studio base URL" : "Local model endpoint";
    byId("pw-model-label").textContent = isLmStudio ? "Gemma model identifier" : "Model name";
    model.placeholder = isLmStudio ? "Discover Gemma 4 E4B automatically" : "";
    endpoint.placeholder = isLmStudio ? "Loopback address and server port" : "Optional local runtime URL";
  }

  function fillProviderSettings() {
    const settings = snapshot.settingsMeta;
    const selected = settings.provider === provider.value;
    model.value = usesLmStudio() ? settings.lmStudioModelId || "" :
      (selected && settings.modelName) || (provider.value === "slm-local" && settings.primaryModelName) ||
      defaultModelFor(provider.value);
    endpoint.value = usesLmStudio() ? settings.lmStudioBaseUrl || "" : settings.slmEndpoint || "";
    for (const [key, field, fallback, scale] of lmNumberFields) {
      field.value = (settings[key] ?? fallback) / scale;
      field.disabled = !usesLmStudio();
    }
    lmClearToken.checked = false;
    apiKey.value = "";
    apiKeyStatus.textContent = selected && settings.hasApiKey ? "(saved)" : "(not shown)";
    displayProviderFields();
  }

  function openSettings() {
    if (!snapshot) return;
    const settings = snapshot.settingsMeta;
    provider.value = settings.provider || "auto";
    fillProviderSettings();
    drawer.classList.remove("hidden");
    doc.body.dataset.settingsOpen = "true";
    settingsButton.setAttribute("aria-expanded", "true");
    provider.focus();
  }

  function closeSettings() {
    apiKey.value = "";
    drawer.classList.add("hidden");
    doc.body.dataset.settingsOpen = "false";
    settingsButton.setAttribute("aria-expanded", "false");
    settingsButton.focus();
  }

  settingsButton.addEventListener("click", () => (drawer.classList.contains("hidden") ? openSettings() : closeSettings()));
  byId("pw-settings-close").addEventListener("click", closeSettings);
  byId("pw-settings-cancel").addEventListener("click", closeSettings);
  errorSettingsBtn.addEventListener("click", () => {
    if (drawer.classList.contains("hidden")) openSettings();
  });
  retryButton.addEventListener("click", () => {
    if (!snapshot?.query) return;
    const hasActivePlan = snapshot.plan && [SESSION_STATES.GUIDING, SESSION_STATES.OFF_TRACK_ON_SITE, SESSION_STATES.AWAY_FROM_SITE].includes(snapshot.status);
    command(() => hasActivePlan ? bridge.returnToTask() : bridge.submitQuery(snapshot.query));
  });

  doc.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !drawer.classList.contains("hidden")) closeSettings();
  });

  provider.addEventListener("change", () => {
    if (snapshot) fillProviderSettings();
  });

  settingsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const cleanModel = model.value.trim() || defaultModelFor(provider.value);
    model.value = cleanModel;
    const payload = { provider: provider.value };
    if (!usesLmStudio()) payload.modelName = cleanModel;
    if (payload.provider === "groq" && apiKey.value.trim()) {
      payload.groqApiKey = apiKey.value.trim();
    }
    if (payload.provider === "gemini" && apiKey.value.trim()) {
      payload.geminiApiKey = apiKey.value.trim();
    }
    if (payload.provider === "slm-local") {
      payload.slmEndpoint = endpoint.value.trim();
      payload.primaryModelName = cleanModel;
    }
    if (usesLmStudio()) {
      payload.lmStudioBaseUrl = endpoint.value.trim();
      payload.lmStudioModelId = cleanModel;
      for (const [key, field, fallback, scale] of lmNumberFields) {
        payload[key] = field.value === "" ? fallback : Math.round(Number(field.value) * scale);
      }
      if (lmClearToken.checked || apiKey.value.trim()) payload.lmStudioApiKey = lmClearToken.checked ? "" : apiKey.value.trim();
    }
    if (await command(() => bridge.updateSettings(payload))) {
      closeSettings();
    }
  });

  function updateChips(field, value) {
    field.querySelectorAll(".pw-chip").forEach((chip) => {
      const selected = chip.dataset.opt === value;
      chip.classList.toggle("selected", selected);
      chip.setAttribute("aria-pressed", String(selected));
    });
  }

  stage.addEventListener("input", (event) => {
    if (event.target.matches("[data-qinput]")) {
      event.target.setCustomValidity("");
      updateChips(event.target.closest(".pw-field"), event.target.value);
    }
  });

  stage.addEventListener("submit", (event) => {
    event.preventDefault();
    if (event.target.id !== "pw-clarifications") return;
    const inputs = Array.from(stage.querySelectorAll("[data-qinput]"));
    for (const input of inputs) {
      if (!input.value.trim()) {
        input.setCustomValidity("Please provide an answer.");
        input.reportValidity();
        return;
      }
    }
    if (inputs.length === 1 && inputs[0].dataset.qinput === "__free__") {
      command(() => bridge.answerClarification(inputs[0].value.trim()));
      return;
    }
    const answers = Object.fromEntries(inputs.map((input) => [input.dataset.qinput, input.value.trim()]));
    command(() => bridge.answerClarification(answers));
  });

  const stageActions = {
    "pw-reset-btn": () => bridge.resetTask(),
    "pw-new-task-btn": () => bridge.resetTask(),
    "pw-return-btn": () => bridge.returnToTask(),
    "pw-confirm-plan": () => bridge.confirmPlan(),
    "pw-cancel-plan": () => bridge.cancelPlan(),
    "pw-rescan-btn": () => bridge.advanceStep(),
    "pw-close-ext-btn": () => bridge.closeExtension(),
    "pw-reconnect-btn": () => bridge.getState()
  };

  stage.addEventListener("click", async (event) => {
    const target = event.target.closest("button");
    if (!target || target.disabled) return;

    if (target.dataset.example) {
      query.value = target.dataset.example;
      query.setCustomValidity("");
      query.focus();
    } else if (target.hasAttribute("data-opt")) {
      const field = target.closest(".pw-field");
      const input = field?.querySelector("input");
      if (input) {
        input.value = target.dataset.opt;
        input.setCustomValidity("");
        updateChips(field, input.value);
      }
    } else if (target.dataset.siteId) {
      await command(() => bridge.selectSite(target.dataset.siteId));
    } else if (Object.hasOwn(stageActions, target.id)) {
      const ok = await command(stageActions[target.id]);
      if (ok && target.id === "pw-close-ext-btn") {
        win.close();
      }
      if (ok && (target.id === "pw-reset-btn" || target.id === "pw-new-task-btn")) {
        query.value = "";
        query.focus();
      }
    }
  });

  async function initialize() {
    const connected = await command(() => {
      bridge.subscribe(render);
      return bridge.getState();
    });
    if (!connected && !snapshot) {
      renderedStage = button("pw-reconnect-btn", "Reconnect", PRIMARY_BTN);
      stage.innerHTML = renderedStage;
    }
  }

  initialize();
}

if (typeof document !== "undefined" && document.getElementById("pw-app")) {
  initPanel();
}
