import assert from "node:assert/strict";
import test from "node:test";
import { SESSION_STATES, UI_MODES } from "../extension/src/contracts/messages.js";
import { SessionManager } from "../extension/src/core/session-manager.js";
import { createStorage } from "../extension/src/core/storage.js";
import { readJson } from "./test-helpers.mjs";

const sitesDb = readJson("extension/src/data/gov-sites-db.json");

function createTestHarness({ modelOverrides = {}, initialTab = null } = {}) {
  const storage = createStorage(null);
  let activeTab = initialTab || {
    id: 10,
    url: "https://www.google.com/",
    title: "New Tab"
  };
  const openedTabs = [];
  const highlights = [];
  let currentUrl = activeTab.url;
  let domScenario = "home";

  const tabController = {
    async getActiveTab() {
      return activeTab;
    },
    async openTab(url) {
      const tab = { id: 42, url, title: "Seva Sindhu Services" };
      activeTab = tab;
      currentUrl = url;
      openedTabs.push(tab);
      return tab;
    },
    async focusTab(tabId, fallbackUrl) {
      activeTab = { id: tabId || 42, url: fallbackUrl || currentUrl, title: "Seva Sindhu Services" };
      return activeTab;
    },
    async waitForTabLoad() {},
    async scanDom() {
      if (domScenario === "home") {
        return {
          url: "https://sevasindhuservices.karnataka.gov.in/home",
          title: "Seva Sindhu",
          headings: ["Citizen Services"],
          breadcrumbs: [],
          elements: [
            { id: "pw-1", tag: "a", label: "Apply for BMTC Bus Pass", href: "/bmtc" },
            { id: "pw-2", tag: "a", label: "About Department", href: "/about" }
          ]
        };
      }
      if (domScenario === "wrong_page") {
        return {
          url: "https://sevasindhuservices.karnataka.gov.in/about",
          title: "About Department",
          headings: ["About"],
          breadcrumbs: ["Home", "About"],
          elements: [
            { id: "pw-7", tag: "a", label: "Home", href: "/home" },
            { id: "pw-8", tag: "button", label: "Contact" }
          ]
        };
      }
      if (domScenario === "done") {
        return {
          url: "https://sevasindhuservices.karnataka.gov.in/acknowledgment",
          title: "Application Submitted",
          headings: ["Application Reference Number Generated"],
          breadcrumbs: [],
          elements: [{ id: "pw-9", tag: "button", label: "Download Receipt" }]
        };
      }
      return null;
    },
    async highlightTarget(tabId, payload) {
      highlights.push({ tabId, ...payload });
    },
    async clearHighlight(tabId) {
      highlights.push({ tabId, cleared: true });
    }
  };

  const mockModel = {
    id: "mock-model",
    kind: "local",
    async init() {},
    async assessQuery({ query, context }) {
      if (!context?.passType && query.toLowerCase().includes("bus pass") && !context?.city) {
        return {
          sufficient: false,
          clarifiedContext: {},
          questions: [
            { id: "passType", prompt: "Which bus pass type?", options: ["Student Pass", "General Pass"] }
          ],
          siteQueryHint: ""
        };
      }
      return {
        sufficient: true,
        clarifiedContext: { state: "Karnataka" },
        questions: [],
        siteQueryHint: query
      };
    },
    async rankOfficialSites({ candidates }) {
      return candidates.map((c, i) => ({ id: c.id, relevanceScore: 100 - i, reason: "Official portal" }));
    },
    async createActionPlan() {
      return {
        title: "BMTC Bus Pass Application",
        summary: "Open the BMTC service on Seva Sindhu and complete your application manually.",
        steps: [
          { stepNumber: 1, title: "Open BMTC Service", description: "Click Apply for BMTC Bus Pass." },
          { stepNumber: 2, title: "Submit Details", description: "Fill your route details and submit." }
        ]
      };
    },
    async decideNextAction({ filteredDom, recoveryContext }) {
      if (recoveryContext) {
        return {
          status: "recover",
          targetId: "pw-7",
          actionType: "navigate_back",
          instruction: "Click Home to go back to the BMTC Bus Pass start page."
        };
      }
      if (filteredDom.url.includes("acknowledgment")) {
        return {
          status: "complete",
          targetId: null,
          actionType: "read",
          instruction: "Application submitted!"
        };
      }
      return {
        status: "guide",
        targetId: "pw-1",
        actionType: "click",
        instruction: "Click 'Apply for BMTC Bus Pass' to begin.",
        stepIndex: 0
      };
    },
    ...modelOverrides
  };

  const manager = new SessionManager({
    storage,
    sitesDb,
    getModelProvider: async () => mockModel,
    tabController,
    fetchImpl: async () => ({ ok: true, status: 200, url: "https://sevasindhuservices.karnataka.gov.in/" })
  });

  return {
    manager,
    highlights,
    openedTabs,
    setDomScenario: (s) => {
      domScenario = s;
    }
  };
}

test("full Search Website flow: clarify -> select site -> open tab -> confirm -> guide -> complete -> reset", async () => {
  const { manager, highlights, openedTabs, setDomScenario } = createTestHarness();

  let snap = await manager.submitQuery("i want to apply for a bmtc bus pass");
  assert.equal(snap.status, SESSION_STATES.CLARIFYING);
  assert.equal(snap.clarifyingQuestions[0].id, "passType");

  snap = await manager.answerClarification({ passType: "Student Pass" });
  assert.equal(snap.status, SESSION_STATES.SELECTING_SITE);
  assert.ok(snap.candidateSites.some((s) => s.id === "sevasindhu-services-ka"));

  snap = await manager.selectSite("sevasindhu-services-ka");
  assert.equal(openedTabs.length, 1);
  assert.equal(openedTabs[0].url, "https://sevasindhuservices.karnataka.gov.in/");
  assert.equal(snap.status, SESSION_STATES.CONFIRMING_PLAN);
  assert.equal(snap.plan.steps.length, 2);

  snap = await manager.confirmPlan();
  assert.equal(snap.status, SESSION_STATES.GUIDING);
  assert.equal(snap.currentGuide.targetId, "pw-1");
  assert.equal(highlights[highlights.length - 1].targetId, "pw-1");

  setDomScenario("done");
  await manager.handleUserInteraction({
    tabId: 42,
    pwId: "pw-1",
    tag: "a",
    label: "Apply for BMTC Bus Pass",
    eventKind: "click"
  });
  snap = await manager.getSnapshot();
  assert.equal(snap.status, SESSION_STATES.COMPLETED);

  snap = await manager.resetTask();
  assert.equal(snap.status, SESSION_STATES.IDLE);
  assert.equal(snap.plan, null);
});

test("rapid duplicate objectives reuse the active operation and a late result cannot overwrite a new objective", async () => {
  let releaseFirst;
  let startedFirst;
  const firstStarted = new Promise((resolve) => { startedFirst = resolve; });
  const queries = [];
  const { manager } = createTestHarness({
    modelOverrides: {
      async assessQuery({ query }) {
        queries.push(query);
        if (query === "initial request") {
          startedFirst();
          await new Promise((resolve) => { releaseFirst = resolve; });
          throw new Error("Old inference failed after the objective changed");
        }
        return { sufficient: false, clarifiedContext: {}, questions: [{ id: "location", prompt: "Which state?" }] };
      }
    }
  });
  const first = manager.submitQuery("initial request");
  await firstStarted;
  assert.equal((await manager.submitQuery("initial request")).busy, true);
  await manager.submitQuery("new request");
  releaseFirst();
  const result = await first;
  assert.deepEqual(queries, ["initial request", "new request"]);
  assert.equal(result.query, "new request");
  assert.equal(result.status, SESSION_STATES.CLARIFYING);
  assert.equal(result.error, null);
});

test("switching tabs while inference runs invalidates its target and restores guidance on return", async () => {
  let release;
  let started;
  const ready = new Promise((resolve) => { started = resolve; });
  let requests = 0;
  const { manager, highlights } = createTestHarness({
    initialTab: { id: 77, url: "https://sevasindhuservices.karnataka.gov.in/home", title: "Seva Sindhu" },
    modelOverrides: {
      async decideNextAction() {
        if (++requests === 1) {
          started();
          await new Promise((resolve) => { release = resolve; });
        }
        return { status: "guide", targetId: "pw-1", actionType: "click", instruction: "Open the pass page." };
      }
    }
  });
  await manager.setMode(UI_MODES.CURRENT_SITE);
  await manager.submitQuery("find the Bengaluru transport service");
  const pending = manager.confirmPlan();
  await ready;
  await manager.handleTabActivated(88, "https://example.org");
  release();
  assert.equal((await pending).status, SESSION_STATES.AWAY_FROM_SITE);
  assert.equal(highlights.some(({ targetId }) => targetId), false);
  await manager.handleTabActivated(77, "https://sevasindhuservices.karnataka.gov.in/home");
  assert.equal((await manager.getSnapshot()).currentGuide.targetId, "pw-1");
});

test("an interrupted worker session restores an actionable retry state", async () => {
  const { manager } = createTestHarness();
  await manager.storage.saveSession({ status: SESSION_STATES.GUIDING, query: "renew pass", busy: true });
  const restored = await manager.getSnapshot();
  assert.equal(restored.busy, false);
  assert.equal(restored.query, "renew pass");
  assert.match(restored.error, /interrupted.*Retry/);
});

test("wrong click triggers OFF_TRACK_ON_SITE recovery highlight and resumes on return", async () => {
  const { manager, highlights, setDomScenario } = createTestHarness({
    initialTab: { id: 77, url: "https://sevasindhuservices.karnataka.gov.in/home", title: "Seva Sindhu" }
  });

  await manager.setMode(UI_MODES.CURRENT_SITE);
  await manager.submitQuery("apply for bmtc student pass", {});
  await manager.answerClarification({ passType: "Student Pass" });
  await manager.confirmPlan();

  setDomScenario("wrong_page");
  await manager.handleUserInteraction({
    tabId: 77,
    pwId: "pw-2",
    tag: "a",
    label: "About Department",
    eventKind: "click"
  });

  let snap = await manager.getSnapshot();
  assert.equal(snap.status, SESSION_STATES.OFF_TRACK_ON_SITE);
  assert.equal(snap.currentGuide.isRecovery, true);
  assert.equal(snap.currentGuide.targetId, "pw-7");
  assert.equal(highlights[highlights.length - 1].isRecovery, true);

  setDomScenario("home");
  await manager.handleUserInteraction({
    tabId: 77,
    pwId: "pw-7",
    tag: "a",
    label: "Home",
    eventKind: "click"
  });

  snap = await manager.getSnapshot();
  assert.equal(snap.status, SESSION_STATES.GUIDING);
  assert.equal(snap.currentGuide.isRecovery, false);
  assert.equal(snap.currentGuide.targetId, "pw-1");
});

test("navigating away pauses with saved memory and auto-resumes on return", async () => {
  const { manager } = createTestHarness({
    initialTab: { id: 88, url: "https://sevasindhuservices.karnataka.gov.in/home", title: "Seva Sindhu" }
  });

  await manager.setMode(UI_MODES.CURRENT_SITE);
  await manager.submitQuery("apply for bmtc student pass");
  await manager.answerClarification({ passType: "Student Pass" });
  await manager.confirmPlan();

  await manager.handleTabActivated(999, "https://www.youtube.com/");
  let snap = await manager.getSnapshot();
  assert.equal(snap.status, SESSION_STATES.AWAY_FROM_SITE);
  assert.equal(snap.plan.title, "BMTC Bus Pass Application");

  await manager.handleTabActivated(88, "https://sevasindhuservices.karnataka.gov.in/home");
  snap = await manager.getSnapshot();
  assert.equal(snap.status, SESSION_STATES.GUIDING);
  assert.equal(snap.currentGuide.targetId, "pw-1");
});

test("On/Off switch clears highlights when off and resumes active guide when turned back on", async () => {
  const { manager, highlights } = createTestHarness({
    initialTab: { id: 55, url: "https://sevasindhuservices.karnataka.gov.in/home", title: "Seva Sindhu" }
  });

  await manager.setMode(UI_MODES.CURRENT_SITE);
  await manager.submitQuery("apply for bmtc pass");
  await manager.answerClarification({ passType: "Student Pass" });
  await manager.confirmPlan();

  let snap = await manager.setEnabled(false);
  assert.equal(snap.enabled, false);
  assert.equal(highlights[highlights.length - 1].cleared, true);

  const blocked = await manager.submitQuery("test while off");
  assert.match(blocked.error, /turned off/i);

  snap = await manager.setEnabled(true);
  assert.equal(snap.enabled, true);
  assert.equal(highlights[highlights.length - 1].targetId, "pw-1");
});

test("handleChildTabCreated follows official .gov.in popup tab and closeExtension disables cleanly", async () => {
  const { manager, highlights } = createTestHarness({
    initialTab: { id: 55, url: "https://sevasindhu.karnataka.gov.in/", title: "Seva Sindhu" }
  });

  await manager.setMode(UI_MODES.CURRENT_SITE);
  await manager.submitQuery("apply for bmtc pass");
  await manager.answerClarification({ passType: "Student Pass" });
  await manager.confirmPlan();

  manager.handleChildTabCreated(55, { id: 66, url: "https://sevasindhuservices.karnataka.gov.in/form" });
  await manager.handleTabActivated(66, "https://sevasindhuservices.karnataka.gov.in/form");
  let snap = await manager.getSnapshot();
  assert.equal(snap.status, SESSION_STATES.GUIDING);

  snap = await manager.closeExtension();
  assert.equal(snap.enabled, false);
  assert.equal(snap.status, SESSION_STATES.IDLE);
  assert.equal(highlights[highlights.length - 1].cleared, true);
});

test("blockingCover fast-path and decisionCache skip redundant model inference calls", async () => {
  let decideCalls = 0;
  let coverActive = true;
  const storage = createStorage(null);
  const tabController = {
    async getActiveTab() {
      return { id: 90, url: "https://sevasindhuservices.karnataka.gov.in/home", title: "Seva Sindhu" };
    },
    async openTab(url) {
      return { id: 90, url, title: "Seva Sindhu" };
    },
    async focusTab() {},
    async waitForTabLoad() {},
    async scanDom() {
      if (coverActive) {
        return {
          url: "https://sevasindhuservices.karnataka.gov.in/home",
          title: "Seva Sindhu",
          headings: ["Services"],
          breadcrumbs: [],
          blockingCover: { closeTargetId: "pw-99", label: "Close" },
          elements: [
            { id: "pw-99", tag: "button", label: "Close" },
            { id: "pw-1", tag: "a", label: "Apply for BMTC Bus Pass" }
          ]
        };
      }
      return {
        url: "https://sevasindhuservices.karnataka.gov.in/home",
        title: "Seva Sindhu",
        headings: ["Services"],
        breadcrumbs: [],
        elements: [{ id: "pw-1", tag: "a", label: "Apply for BMTC Bus Pass" }]
      };
    },
    async highlightTarget() {},
    async clearHighlight() {}
  };

  const manager = new SessionManager({
    storage,
    sitesDb,
    tabController,
    getModelProvider: async () => ({
      id: "spy-model",
      kind: "local",
      async init() {},
      async assessQuery() {
        return { sufficient: true, clarifiedContext: {}, questions: [] };
      },
      async rankOfficialSites() {
        return [];
      },
      async createActionPlan() {
        return {
          title: "Plan",
          summary: "Steps",
          steps: [
            { stepNumber: 1, title: "Step 1", description: "Open BMTC" },
            { stepNumber: 2, title: "Step 2", description: "Submit" }
          ]
        };
      },
      async decideNextAction() {
        decideCalls += 1;
        return { status: "guide", targetId: "pw-1", actionType: "click", instruction: "Click Apply" };
      }
    })
  });

  await manager.setMode(UI_MODES.CURRENT_SITE);
  await manager.submitQuery("apply for bmtc pass");
  let snap = await manager.confirmPlan();

  assert.equal(decideCalls, 0, "blockingCover must skip model inference");
  assert.equal(snap.currentGuide.targetId, "pw-99");
  assert.equal(snap.currentStepIndex, 0);

  coverActive = false;
  await manager.handleUserInteraction({ tabId: 90, pwId: "pw-99", tag: "button", label: "Close", eventKind: "click" });
  snap = await manager.getSnapshot();
  assert.equal(snap.currentStepIndex, 0, "Dismissing blocker must not skip Step 1");
  assert.equal(decideCalls, 1);

  await manager.handleTabActivated(999, "https://www.google.com/");
  await manager.handleTabActivated(90, "https://sevasindhuservices.karnataka.gov.in/home");
  assert.equal(decideCalls, 1, "Unchanged DOM on return must hit decisionCache");
});

test("navigation link click debounce is cancelled when tab enters loading state", async () => {
  let decideCalls = 0;
  const { manager } = createTestHarness({
    initialTab: { id: 91, url: "https://sevasindhuservices.karnataka.gov.in/home", title: "Seva Sindhu" },
    modelOverrides: {
      async decideNextAction() {
        decideCalls += 1;
        return { status: "guide", targetId: "pw-1", actionType: "click", instruction: "Click Apply" };
      }
    }
  });

  await manager.setMode(UI_MODES.CURRENT_SITE);
  await manager.submitQuery("apply for bmtc pass");
  await manager.answerClarification({ passType: "Student Pass" });
  await manager.confirmPlan();
  assert.equal(decideCalls, 1);

  await manager.handleUserInteraction({
    tabId: 91,
    pwId: "pw-1",
    tag: "a",
    href: "/bmtc-form",
    label: "Apply for BMTC Bus Pass",
    eventKind: "click"
  });
  await manager.handleTabUpdated(91, { status: "loading" }, { url: "https://sevasindhuservices.karnataka.gov.in/bmtc-form" });
  await new Promise((r) => setTimeout(r, 220));
  assert.equal(decideCalls, 1, "Pending old-page scan must be cancelled on navigation loading");
});

test("two-stage fallback retries with full DOM when top 28 elements yield uncertain", async () => {
  const calls = [];
  const fortyElements = Array.from({ length: 40 }, (_, i) => ({
    id: `pw-${i + 1}`,
    tag: "a",
    label: i === 34 ? "Citizen Corner" : `Service Option ${i + 1}`
  }));

  const manager = new SessionManager({
    storage: createStorage(null),
    sitesDb,
    tabController: {
      async getActiveTab() {
        return { id: 92, url: "https://sevasindhuservices.karnataka.gov.in/home", title: "Seva Sindhu" };
      },
      async openTab(url) {
        return { id: 92, url, title: "Seva Sindhu" };
      },
      async focusTab() {},
      async waitForTabLoad() {},
      async scanDom() {
        return {
          url: "https://sevasindhuservices.karnataka.gov.in/home",
          title: "Seva Sindhu",
          headings: ["Services"],
          breadcrumbs: [],
          elements: fortyElements
        };
      },
      async highlightTarget() {},
      async clearHighlight() {}
    },
    getModelProvider: async () => ({
      id: "two-stage-model",
      kind: "local",
      async init() {},
      async assessQuery() {
        return { sufficient: true, clarifiedContext: {}, questions: [] };
      },
      async rankOfficialSites() {
        return [];
      },
      async createActionPlan() {
        return {
          title: "Plan",
          summary: "Steps",
          steps: [{ stepNumber: 1, title: "Open", description: "Open Citizen Corner" }]
        };
      },
      async decideNextAction({ filteredDom }) {
        calls.push(filteredDom.elements.length);
        const target = filteredDom.elements.find((e) => e.label === "Citizen Corner");
        if (!target) {
          return { status: "uncertain", targetId: null, actionType: "read", instruction: "Option not visible" };
        }
        return { status: "guide", targetId: target.id, actionType: "click", instruction: "Click Citizen Corner" };
      }
    })
  });

  await manager.setMode(UI_MODES.CURRENT_SITE);
  await manager.submitQuery("apply for bmtc pass");
  const snap = await manager.confirmPlan();

  assert.deepEqual(calls, [28, 40]);
  assert.equal(snap.currentGuide.targetId, "pw-35");
  assert.equal(snap.currentGuide.targetLabel, "Citizen Corner");
});


