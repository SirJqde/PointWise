import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CORE_EVENTS, SESSION_STATES, UI_ACTIONS, UI_MODES } from "../extension/src/contracts/messages.js";
import { createDefaultUiState } from "../extension/src/contracts/ui-interface.js";
import { createUiBridge } from "../extension/src/ui/bridge-client.js";
import { busyLabelFor, escapeHtml, stageView } from "../extension/src/ui/panel.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("ui bridge correlates requests and broadcasts state updates", async () => {
  const listeners = [];
  const disconnectListeners = [];
  const sent = [];

  const mockPort = {
    onMessage: { addListener: (fn) => listeners.push(fn) },
    onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
    postMessage(msg) {
      sent.push(msg);
      queueMicrotask(() => {
        for (const fn of listeners) {
          fn({ id: msg.id, ok: true, data: { enabled: true, echo: msg.type } });
        }
      });
    }
  };

  const bridge = createUiBridge({ connect: () => mockPort });
  const receivedUpdates = [];
  bridge.subscribe((s) => receivedUpdates.push(s));

  const res = await bridge.submitQuery("bmtc bus pass");
  assert.equal(res.echo, UI_ACTIONS.SUBMIT_QUERY);
  assert.equal(sent[0].payload.query, "bmtc bus pass");

  for (const fn of listeners) {
    fn({ type: CORE_EVENTS.STATE_UPDATED, payload: { status: "guiding" } });
  }
  assert.equal(receivedUpdates[0].status, "guiding");
});

test("ui bridge covers all UI_ACTIONS endpoints and sendMessage fallback", async () => {
  const sent = [];
  const bridge = createUiBridge({
    sendMessage: async (msg) => {
      sent.push(msg);
      return { ok: true, data: { echo: msg.type, payload: msg.payload } };
    }
  });

  await bridge.getState();
  await bridge.setEnabled(false);
  await bridge.setMode("current_site");
  await bridge.submitQuery("student bus pass");
  await bridge.answerClarification({ city: "Bengaluru" });
  await bridge.selectSite("sevasindhu-services-ka");
  await bridge.confirmPlan();
  await bridge.cancelPlan();
  await bridge.advanceStep();
  await bridge.returnToTask();
  await bridge.resetTask();
  await bridge.closeExtension();
  await bridge.updateSettings({ provider: "gemini", modelName: "gemini-3.8-flash", geminiApiKey: "test" });

  assert.deepEqual(
    sent.map((m) => m.type),
    [
      UI_ACTIONS.GET_STATE,
      UI_ACTIONS.SET_ENABLED,
      UI_ACTIONS.SET_MODE,
      UI_ACTIONS.SUBMIT_QUERY,
      UI_ACTIONS.ANSWER_CLARIFICATION,
      UI_ACTIONS.SELECT_SITE,
      UI_ACTIONS.CONFIRM_PLAN,
      UI_ACTIONS.CANCEL_PLAN,
      UI_ACTIONS.ADVANCE_STEP,
      UI_ACTIONS.RETURN_TO_TASK,
      UI_ACTIONS.RESET_TASK,
      UI_ACTIONS.CLOSE_EXTENSION,
      UI_ACTIONS.UPDATE_SETTINGS
    ]
  );
  assert.equal(sent[1].payload.enabled, false);
  assert.equal(sent[2].payload.mode, "current_site");
  assert.equal(sent[5].payload.siteId, "sevasindhu-services-ka");
  assert.equal(sent[12].payload.provider, "gemini");
});

test("ui bridge rejects in-flight port requests on disconnect", async () => {
  const disconnectListeners = [];
  const mockPort = {
    onMessage: { addListener: () => {} },
    onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
    postMessage() {}
  };
  const bridge = createUiBridge({ connect: () => mockPort });
  const pendingPromise = bridge.getState();
  disconnectListeners[0]();
  await assert.rejects(pendingPromise, /restarted/i);
});

test("side panel UI respects MV3 CSP and architecture boundaries", () => {
  const uiDir = path.join(ROOT, "extension/src/ui");
  const files = fs.readdirSync(uiDir).filter((f) => /\.(html|css|js)$/i.test(f));
  assert.ok(files.includes("panel.html"));
  assert.ok(files.includes("panel.css"));
  assert.ok(files.includes("panel.js"));
  assert.ok(files.includes("bridge-client.js"));

  for (const file of files) {
    const src = fs.readFileSync(path.join(uiDir, file), "utf8");
    assert.doesNotMatch(src, /\bchrome\.(tabs|scripting|storage)\b/, `${file} must not access restricted chrome APIs`);
    assert.doesNotMatch(src, /https?:\/\//i, `${file} must not reference remote URLs or CDNs`);
  }

  const html = fs.readFileSync(path.join(uiDir, "panel.html"), "utf8");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, "panel.html must not contain inline <script>");
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "panel.html must not contain inline event handlers");
  assert.doesNotMatch(html, /Your portal\s*<br\s*\/?>\s*<em>guide\.<\/em>/i, "panel.html must not include removed hero banner");

  const css = fs.readFileSync(path.join(uiDir, "panel.css"), "utf8");
  assert.match(css, /#FBF6F2/i);
  assert.match(css, /#EADFD8/i);
  assert.match(css, /#9A8A84/i);
  assert.match(css, /#2A1218/i);
  assert.match(css, /#E0218A/i);
  assert.match(css, /#7A1B3A/i);
  assert.match(css, /#651630/i);
  assert.match(css, /body\[data-enabled="false"\]\s+\.pw-tabs/i);

  const panelJs = fs.readFileSync(path.join(uiDir, "panel.js"), "utf8");
  const idsInHtml = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const idsInJs = [...new Set([...panelJs.matchAll(/byId\("([^"]+)"\)/g)].map((m) => m[1]))];
  for (const id of idsInJs) {
    assert.ok(idsInHtml.has(id), `panel.js references missing HTML id: ${id}`);
  }
});

test("stageView renders every UiSnapshot status and escapes dynamic content", () => {
  const base = createDefaultUiState();

  assert.equal(stageView({ ...base, enabled: false }), "");
  assert.match(stageView({ ...base, mode: UI_MODES.SEARCH_SITE }), /Apply for a student bus pass/);
  assert.match(stageView({ ...base, mode: UI_MODES.CURRENT_SITE }), /Find the application form/);
  assert.equal(stageView({ ...base, busy: true }), "");

  const clarifyHtml = stageView({
    ...base,
    status: SESSION_STATES.CLARIFYING,
    clarifyingQuestions: [{ id: "city", prompt: "Which <city>?", options: ["Bengaluru", "Delhi"] }]
  });
  assert.match(clarifyHtml, /Which &lt;city&gt;\?/);
  assert.match(clarifyHtml, /data-opt="Bengaluru"/);

  const freeClarifyHtml = stageView({
    ...base,
    status: SESSION_STATES.CLARIFYING,
    clarifyingQuestions: []
  });
  assert.match(freeClarifyHtml, /data-qinput="__free__"/);

  const siteHtml = stageView({
    ...base,
    status: SESSION_STATES.SELECTING_SITE,
    candidateSites: [
      {
        id: "sevasindhu-services-ka",
        name: "Seva Sindhu",
        url: "https://sevasindhuservices.karnataka.gov.in/",
        domain: "sevasindhuservices.karnataka.gov.in",
        state: "Karnataka",
        category: "Transport",
        description: "Official portal",
        verifiedLive: true
      }
    ]
  });
  assert.match(siteHtml, /Verified live/);
  assert.match(siteHtml, /data-site-id="sevasindhu-services-ka"/);

  const planHtml = stageView({
    ...base,
    status: SESSION_STATES.CONFIRMING_PLAN,
    selectedSite: { domain: "sevasindhuservices.karnataka.gov.in" },
    plan: {
      title: "BMTC Pass",
      summary: "Complete manually",
      steps: [{ stepNumber: 1, title: "Open service", description: "Click apply" }]
    }
  });
  assert.match(planHtml, /pw-confirm-plan/);
  assert.match(planHtml, /pw-cancel-plan/);

  const guideHtml = stageView({
    ...base,
    status: SESSION_STATES.GUIDING,
    plan: {
      title: "BMTC Pass",
      summary: "Summary",
      steps: [
        { stepNumber: 1, title: "Open", description: "" },
        { stepNumber: 2, title: "Enter OTP", description: "Check SMS" }
      ]
    },
    currentStepIndex: 1,
    currentGuide: {
      targetId: "pw-9",
      targetLabel: "OTP Box",
      actionType: "input",
      instruction: "Enter your OTP manually.",
      sensitivity: "otp",
      isRecovery: false
    }
  });
  assert.match(guideHtml, /Step 2 of 2/);
  assert.match(guideHtml, /Manual privacy step · OTP/);
  assert.match(guideHtml, /pw-rescan-btn/);
  assert.match(guideHtml, /pw-reset-btn/);

  const recoveryHtml = stageView({
    ...base,
    status: SESSION_STATES.OFF_TRACK_ON_SITE,
    recovery: { offTrackReason: "Wrong link clicked", lastValidUrl: "https://a.gov.in", lastValidTitle: "Home" },
    currentGuide: { targetId: "pw-1", targetLabel: "Back", actionType: "navigate_back", instruction: "Click Back", sensitivity: "normal", isRecovery: true }
  });
  assert.match(recoveryHtml, /Wrong link clicked/);
  assert.match(recoveryHtml, /Click Back/);

  const awayHtml = stageView({
    ...base,
    status: SESSION_STATES.AWAY_FROM_SITE,
    plan: { title: "BMTC Pass", summary: "", steps: [{ stepNumber: 1, title: "Open", description: "" }] },
    recovery: { offTrackReason: "Switched tab", lastValidUrl: "https://a.gov.in", lastValidTitle: "Seva Sindhu" }
  });
  assert.match(awayHtml, /Return to Official Page/);
  assert.match(awayHtml, /pw-return-btn/);

  const completedHtml = stageView({
    ...base,
    status: SESSION_STATES.COMPLETED,
    plan: { title: "BMTC Pass", summary: "", steps: [] }
  });
  assert.match(completedHtml, /New Task/);
  assert.match(completedHtml, /Close Extension/);
  assert.match(completedHtml, /pw-new-task-btn/);
  assert.match(completedHtml, /pw-close-ext-btn/);

  const errorHtml = stageView({ ...base, status: SESSION_STATES.ERROR, error: "Bad key" });
  assert.match(errorHtml, /pw-reset-btn/);

  assert.equal(escapeHtml('<script>"x"</script>'), "&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
  assert.match(busyLabelFor({ status: SESSION_STATES.GUIDING }), /Scanning page/);
});

test("manifest.json references valid existing files", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "extension/manifest.json"), "utf8"));
  assert.equal(manifest.name, "PointWise");
  assert.equal(manifest.manifest_version, 3);
  const paths = [
    manifest.background.service_worker,
    manifest.side_panel.default_path,
    ...Object.values(manifest.icons),
    ...manifest.content_scripts.flatMap((c) => c.js)
  ];
  for (const rel of paths) {
    assert.ok(fs.existsSync(path.join(ROOT, "extension", rel)), `Missing file: ${rel}`);
  }
});
