import { SESSION_STATES, UI_MODES } from "../contracts/messages.js";
import { createUiBridge } from "./bridge-client.js";

const bridge = createUiBridge();

const el = {
  enableToggle: document.getElementById("pw-enable-toggle"),
  settingsBtn: document.getElementById("pw-settings-btn"),
  settingsDrawer: document.getElementById("pw-settings-drawer"),
  settingsClose: document.getElementById("pw-settings-close"),
  providerSelect: document.getElementById("pw-provider-select"),
  apiKeyWrap: document.getElementById("pw-apikey-wrap"),
  apiKeyStatus: document.getElementById("pw-apikey-status"),
  apiKeyInput: document.getElementById("pw-apikey-input"),
  modelInput: document.getElementById("pw-model-input"),
  settingsSave: document.getElementById("pw-settings-save"),
  offBanner: document.getElementById("pw-off-banner"),
  tabCurrent: document.getElementById("tab-current"),
  tabSearch: document.getElementById("tab-search"),
  sitePill: document.getElementById("pw-site-pill"),
  queryForm: document.getElementById("pw-query-form"),
  queryInput: document.getElementById("pw-query-input"),
  querySubmit: document.getElementById("pw-query-submit"),
  busy: document.getElementById("pw-busy"),
  error: document.getElementById("pw-error"),
  stage: document.getElementById("pw-stage")
};

let latestState = null;

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSitePill(state) {
  if (state.mode === UI_MODES.CURRENT_SITE) {
    const host = state.activeTab?.hostname || "No active webpage";
    const badge = state.activeTab?.isOfficialGov
      ? `<span class="pw-badge pw-badge-gov">Official .gov.in/.nic.in</span>`
      : `<span class="pw-badge pw-badge-neutral">Current Tab</span>`;
    el.sitePill.innerHTML = `<span>Site: <strong>${esc(host)}</strong></span>${badge}`;
  } else {
    el.sitePill.innerHTML = `<span>Mode: <strong>Find Official Website &amp; Guide</strong></span><span class="pw-badge pw-badge-gov">Verified DB</span>`;
  }
}

function renderClarifying(state) {
  const answers = {};
  const blocks = state.clarifyingQuestions
    .map((q) => {
      const chips = (q.options || [])
        .map(
          (opt) =>
            `<button type="button" class="pw-chip" data-qid="${esc(q.id)}" data-opt="${esc(opt)}">${esc(opt)}</button>`
        )
        .join("");
      return `
        <div class="pw-field">
          <span>${esc(q.prompt)}</span>
          ${chips ? `<div class="pw-chips">${chips}</div>` : ""}
          <input type="text" data-qinput="${esc(q.id)}" placeholder="Or type your answer..." />
        </div>
      `;
    })
    .join("");

  el.stage.innerHTML = `
    <div class="pw-card">
      <h3>More Context Needed</h3>
      ${blocks}
      <div class="pw-row-actions">
        <button id="pw-clarify-submit" class="pw-btn pw-btn-primary">Continue</button>
        <button id="pw-reset-btn" class="pw-btn">Cancel</button>
      </div>
    </div>
  `;

  el.stage.querySelectorAll(".pw-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const qid = chip.dataset.qid;
      const opt = chip.dataset.opt;
      answers[qid] = opt;
      const input = Array.from(el.stage.querySelectorAll("[data-qinput]")).find((n) => n.dataset.qinput === qid);
      if (input) input.value = opt;
      el.stage.querySelectorAll(".pw-chip").forEach((c) => {
        if (c.dataset.qid === qid) c.classList.remove("selected");
      });
      chip.classList.add("selected");
    });
  });

  el.stage.querySelector("#pw-clarify-submit")?.addEventListener("click", () => {
    el.stage.querySelectorAll("[data-qinput]").forEach((inp) => {
      if (inp.value.trim()) answers[inp.dataset.qinput] = inp.value.trim();
    });
    bridge.answerClarification(answers).catch(showError);
  });

  el.stage.querySelector("#pw-reset-btn")?.addEventListener("click", () => {
    el.queryInput.value = "";
    bridge.resetTask().catch(showError);
  });
}

function renderSiteList(state) {
  const items = (state.candidateSites || [])
    .map((site) => {
      const badge = site.verifiedLive
        ? `<span class="pw-badge pw-badge-gov">Verified Live Official</span>`
        : `<span class="pw-badge pw-badge-gov">Verified Official DB</span>`;
      return `
        <button type="button" class="pw-site-item" data-site-id="${esc(site.id)}">
          <div class="pw-card-head">
            <span class="pw-site-name">${esc(site.name)}</span>
            ${badge}
          </div>
          <div class="pw-site-url">${esc(site.url)}</div>
          <div class="pw-site-desc">${esc(site.reason || site.description)}</div>
        </button>
      `;
    })
    .join("");

  el.stage.innerHTML = `
    <div class="pw-card">
      <div class="pw-card-head">
        <h3>Official Websites Found</h3>
        <button id="pw-reset-btn" class="pw-link-btn">Reset</button>
      </div>
      <div class="pw-site-list">${items || "<p>No matching official portals found.</p>"}</div>
    </div>
  `;

  el.stage.querySelectorAll("[data-site-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      bridge.selectSite(btn.dataset.siteId).catch(showError);
    });
  });
  el.stage.querySelector("#pw-reset-btn")?.addEventListener("click", () => {
    el.queryInput.value = "";
    bridge.resetTask().catch(showError);
  });
}

function renderPlanConfirmation(state) {
  const stepsHtml = (state.plan?.steps || [])
    .map((s) => `<li><strong>${esc(s.title)}</strong>: ${esc(s.description)}</li>`)
    .join("");

  el.stage.innerHTML = `
    <div class="pw-card">
      <h3>${esc(state.plan?.title || "Step Summary")}</h3>
      <p>${esc(state.plan?.summary || "")}</p>
      <ol class="pw-steps">${stepsHtml}</ol>
      <div class="pw-row-actions">
        <button id="pw-confirm-plan" class="pw-btn pw-btn-primary">Confirm &amp; Start</button>
        <button id="pw-cancel-plan" class="pw-btn">Back</button>
      </div>
    </div>
  `;

  el.stage.querySelector("#pw-confirm-plan")?.addEventListener("click", () => {
    bridge.confirmPlan().catch(showError);
  });
  el.stage.querySelector("#pw-cancel-plan")?.addEventListener("click", () => {
    bridge.cancelPlan().catch(showError);
  });
}

function renderGuiding(state) {
  const isRecovery = state.status === SESSION_STATES.OFF_TRACK_ON_SITE;
  const steps = state.plan?.steps || [];
  const currentNum = state.currentStepIndex + 1;
  const stepsHtml = steps
    .map((s, idx) => {
      const cls =
        idx < state.currentStepIndex ? "pw-step-done" : idx === state.currentStepIndex ? "pw-step-active" : "";
      return `<li class="${cls}">${esc(s.title)}</li>`;
    })
    .join("");

  el.stage.innerHTML = `
    <div class="pw-card ${isRecovery ? "pw-card-warn" : ""}">
      <div class="pw-card-head">
        <h3>${isRecovery ? "Return to Previous Step" : `Step ${currentNum} of ${Math.max(1, steps.length)}`}</h3>
        <span class="pw-badge ${isRecovery ? "pw-badge-warn" : "pw-badge-gov"}">
          ${isRecovery ? "Off Track" : "Guiding"}
        </span>
      </div>
      ${isRecovery && state.recovery?.offTrackReason ? `<p><strong>${esc(state.recovery.offTrackReason)}</strong></p>` : ""}
      <p>${esc(state.currentGuide?.instruction || "Inspect the highlighted option on the page.")}</p>
      ${
        state.currentGuide?.sensitivity && state.currentGuide.sensitivity !== "normal"
          ? `<div class="pw-banner pw-banner-muted"><strong>Privacy Step (${esc(state.currentGuide.sensitivity.toUpperCase())}):</strong> Complete this sensitive input yourself.</div>`
          : ""
      }
      ${
        state.currentGuide?.targetLabel
          ? `<div class="pw-privacy-hint">Target element: <strong>${esc(state.currentGuide.targetLabel)}</strong></div>`
          : ""
      }
      <div class="pw-row-actions">
        <button id="pw-rescan-btn" class="pw-btn">Re-scan / Next Step</button>
        <button id="pw-reset-btn" class="pw-btn">Stop</button>
      </div>
    </div>
    <div class="pw-card">
      <h3>Task Steps</h3>
      <ol class="pw-steps">${stepsHtml}</ol>
    </div>
  `;

  el.stage.querySelector("#pw-rescan-btn")?.addEventListener("click", () => {
    bridge.advanceStep().catch(showError);
  });
  el.stage.querySelector("#pw-reset-btn")?.addEventListener("click", () => {
    el.queryInput.value = "";
    bridge.resetTask().catch(showError);
  });
}

function renderAway(state) {
  el.stage.innerHTML = `
    <div class="pw-card pw-card-warn">
      <div class="pw-card-head">
        <h3>Task Paused</h3>
        <span class="pw-badge pw-badge-warn">Memory Saved</span>
      </div>
      <p>${esc(state.recovery?.offTrackReason || "You navigated away from the active website.")}</p>
      <div class="pw-row-actions">
        <button id="pw-return-btn" class="pw-btn pw-btn-warn">Return to Official Page</button>
        <button id="pw-reset-btn" class="pw-btn">Cancel Task</button>
      </div>
    </div>
  `;

  el.stage.querySelector("#pw-return-btn")?.addEventListener("click", () => {
    bridge.returnToTask().catch(showError);
  });
  el.stage.querySelector("#pw-reset-btn")?.addEventListener("click", () => {
    el.queryInput.value = "";
    bridge.resetTask().catch(showError);
  });
}

function renderCompleted(state) {
  el.stage.innerHTML = `
    <div class="pw-card pw-card-success">
      <h3>Task Completed</h3>
      <p>You have finished <strong>${esc(state.plan?.title || "your guided task")}</strong>. Would you like to start another task or close PointWise?</p>
      <div class="pw-row-actions">
        <button id="pw-new-task-btn" class="pw-btn pw-btn-primary">New Task</button>
        <button id="pw-close-ext-btn" class="pw-btn">Close Extension</button>
      </div>
    </div>
  `;

  el.stage.querySelector("#pw-new-task-btn")?.addEventListener("click", () => {
    el.queryInput.value = "";
    bridge.resetTask().catch(showError);
  });
  el.stage.querySelector("#pw-close-ext-btn")?.addEventListener("click", async () => {
    await bridge.closeExtension().catch(() => {});
    window.close();
  });
}

function showError(err) {
  el.error.textContent = err?.message || String(err);
  el.error.classList.remove("hidden");
}

function render(state) {
  latestState = state;
  el.enableToggle.checked = Boolean(state.enabled);
  el.offBanner.classList.toggle("hidden", Boolean(state.enabled));

  el.tabCurrent.classList.toggle("active", state.mode === UI_MODES.CURRENT_SITE);
  el.tabSearch.classList.toggle("active", state.mode === UI_MODES.SEARCH_SITE);
  el.queryInput.disabled = !state.enabled || state.busy;
  el.querySubmit.disabled = !state.enabled || state.busy;

  if (document.activeElement !== el.queryInput && state.query && !el.queryInput.value) {
    el.queryInput.value = state.query;
  }

  if (el.settingsDrawer.classList.contains("hidden")) {
    el.providerSelect.value = state.settingsMeta?.provider || "gemini";
    el.modelInput.value = state.settingsMeta?.modelName || "gemini-3.8-flash";
    el.apiKeyWrap.classList.toggle("hidden", el.providerSelect.value !== "gemini");
  }
  if (el.apiKeyStatus) {
    el.apiKeyStatus.textContent = state.settingsMeta?.hasApiKey ? "(Saved locally)" : "(Not set)";
  }

  renderSitePill(state);
  el.busy.classList.toggle("hidden", !state.busy);

  if (state.error) {
    el.error.textContent = state.error;
    el.error.classList.remove("hidden");
  } else {
    el.error.classList.add("hidden");
  }

  if (!state.enabled) {
    el.stage.innerHTML = "";
    return;
  }

  switch (state.status) {
    case SESSION_STATES.CLARIFYING:
      renderClarifying(state);
      break;
    case SESSION_STATES.SELECTING_SITE:
      renderSiteList(state);
      break;
    case SESSION_STATES.CONFIRMING_PLAN:
      renderPlanConfirmation(state);
      break;
    case SESSION_STATES.GUIDING:
    case SESSION_STATES.OFF_TRACK_ON_SITE:
      renderGuiding(state);
      break;
    case SESSION_STATES.AWAY_FROM_SITE:
      renderAway(state);
      break;
    case SESSION_STATES.COMPLETED:
      renderCompleted(state);
      break;
    default:
      el.stage.innerHTML = `
        <div class="pw-card">
          <p class="pw-privacy-hint">
            Enter your goal above. PointWise verifies official Indian government sites, confirms steps with you, and highlights each option without clicking or typing.
          </p>
        </div>
      `;
  }
}

el.enableToggle.addEventListener("change", () => {
  bridge.setEnabled(el.enableToggle.checked).catch(showError);
});

el.tabCurrent.addEventListener("click", () => {
  bridge.setMode(UI_MODES.CURRENT_SITE).catch(showError);
});

el.tabSearch.addEventListener("click", () => {
  bridge.setMode(UI_MODES.SEARCH_SITE).catch(showError);
});

el.queryForm.addEventListener("submit", (e) => {
  e.preventDefault();
  bridge.submitQuery(el.queryInput.value).catch(showError);
});

el.queryInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    bridge.submitQuery(el.queryInput.value).catch(showError);
  }
});

el.settingsBtn.addEventListener("click", () => {
  el.settingsDrawer.classList.toggle("hidden");
});

el.settingsClose.addEventListener("click", () => {
  el.settingsDrawer.classList.add("hidden");
});

el.providerSelect.addEventListener("change", () => {
  const isGemini = el.providerSelect.value === "gemini";
  el.apiKeyWrap.classList.toggle("hidden", !isGemini);
  if (isGemini && el.modelInput.value === "local-slm") {
    el.modelInput.value = "gemini-3.8-flash";
  } else if (!isGemini && el.modelInput.value.startsWith("gemini")) {
    el.modelInput.value = "local-slm";
  }
});

el.settingsSave.addEventListener("click", async () => {
  const payload = {
    provider: el.providerSelect.value,
    modelName: el.modelInput.value.trim()
  };
  if (el.apiKeyInput.value.trim()) {
    payload.geminiApiKey = el.apiKeyInput.value.trim();
  }
  await bridge.updateSettings(payload).catch(showError);
  el.apiKeyInput.value = "";
  el.settingsDrawer.classList.add("hidden");
});

bridge.subscribe((snapshot) => {
  render(snapshot);
});

bridge.getState().then(render).catch(showError);
