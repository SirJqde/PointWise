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

