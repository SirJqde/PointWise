import { SESSION_STATES, UI_MODES } from "../contracts/messages.js";
import { buildUiSnapshot } from "../contracts/ui-interface.js";
import { extractHostname, findAndVerifyOfficialSites, isOfficialIndianGovUrl } from "./site-verifier.js";

function getOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

function createInitialSession(overrides = {}) {
  return {
    enabled: true,
    mode: UI_MODES.SEARCH_SITE,
    status: SESSION_STATES.IDLE,
    busy: false,
    query: "",
    clarifyingQuestions: [],
    context: {},
    candidateSites: [],
    selectedSite: null,
    plan: null,
    currentStepIndex: 0,
    currentGuide: null,
    recovery: null,
    previousStatusBeforeAway: null,
    targetTabId: null,
    allowedOrigins: [],
    lastValidUrl: "",
    lastValidTitle: "",
    history: [],
    error: null,
    ...overrides
  };
}

export class SessionManager {
  constructor({ storage, sitesDb, getModelProvider, tabController, fetchImpl, onStateChange }) {
    this.storage = storage;
    this.sitesDb = sitesDb;
    this.getModelProvider = getModelProvider;
    this.tabController = tabController;
    this.fetchImpl = fetchImpl || globalThis.fetch;
    this.onStateChange = onStateChange || (() => { });
    this.session = createInitialSession();
    this.settings = null;
    this.initialized = false;
    this.pendingOffTrack = null;
    this.guidanceSeq = 0;
    this.pendingNavTimer = null;
    this.decisionCache = new Map();
  }

  _cancelPendingNavScan() {
    if (this.pendingNavTimer) {
      clearTimeout(this.pendingNavTimer);
      this.pendingNavTimer = null;
    }
  }

  _buildDomCacheKey(filteredDom) {
    const els = (filteredDom.elements || [])
      .map((e) => `${e.id}:${e.tag}:${e.label}:${e.sensitivity || ""}:${e.state?.hasValue ? 1 : 0}:${e.state?.disabled ? 1 : 0}:${e.state?.checked ? 1 : 0}`)
      .join("|");
    return `${filteredDom.url || ""}|${this.session.currentStepIndex}|${filteredDom.activeModal || ""}|${(filteredDom.headings || []).join(",")}|${els}`;
  }

  async init() {
    if (this.initialized) return;
    this.settings = await this.storage.loadSettings();
    const saved = await this.storage.loadSession();
    if (saved) {
      this.session = createInitialSession({ ...saved, busy: false });
    }
    this.initialized = true;
  }

  async getSnapshot() {
    await this.init();
    const activeTab = await this.tabController.getActiveTab().catch(() => null);
    const activeTabInfo = activeTab
      ? {
        id: activeTab.id ?? null,
        url: activeTab.url || "",
        hostname: extractHostname(activeTab.url || ""),
        title: activeTab.title || "",
        isOfficialGov: isOfficialIndianGovUrl(activeTab.url || "")
      }
      : null;
    return buildUiSnapshot(this.session, this.settings, activeTabInfo);
  }

  async persistAndNotify() {
    await this.storage.saveSession(this.session);
    const snap = await this.getSnapshot();
    this.onStateChange(snap);
    return snap;
  }

  async setBusy(flag) {
    this.session.busy = flag;
    await this.persistAndNotify();
  }

  async setEnabled(enabled) {
    await this.init();
    this.session.enabled = Boolean(enabled);
    if (!this.session.enabled) {
      if (this.session.targetTabId) {
        await this.tabController.clearHighlight(this.session.targetTabId).catch(() => { });
      }
      const active = await this.tabController.getActiveTab().catch(() => null);
      if (active?.id) {
        await this.tabController.clearHighlight(active.id).catch(() => { });
      }
    } else if (
      this.session.status === SESSION_STATES.GUIDING ||
      this.session.status === SESSION_STATES.OFF_TRACK_ON_SITE
    ) {
      await this.runGuidanceStep().catch(() => { });
    }
    return this.persistAndNotify();
  }

  async setMode(mode) {
    await this.init();
    if (mode !== UI_MODES.CURRENT_SITE && mode !== UI_MODES.SEARCH_SITE) {
      throw new Error(`Invalid UI mode: ${mode}`);
    }
    this.session.mode = mode;
    this.session.error = null;
    return this.persistAndNotify();
  }

  async updateSettings(newSettings) {
    await this.init();
    this.settings = {
      ...this.settings,
      ...newSettings,
      groqApiKey:
        newSettings.groqApiKey !== undefined ? String(newSettings.groqApiKey).trim() : this.settings.groqApiKey,
      geminiApiKey:
        newSettings.geminiApiKey !== undefined ? String(newSettings.geminiApiKey).trim() : this.settings.geminiApiKey
    };
    await this.storage.saveSettings(this.settings);
    this.session.error = null;
    return this.persistAndNotify();
  }

  async submitQuery(queryText) {
    await this.init();
    if (!this.session.enabled) {
      this.session.error = "PointWise is turned off. Enable the switch to start guidance.";
      return this.persistAndNotify();
    }
    const query = String(queryText || "").trim();
    if (!query) {
      this.session.error = "Please enter what you need help with.";
      return this.persistAndNotify();
    }

    if (this.session.targetTabId) {
      await this.tabController.clearHighlight(this.session.targetTabId).catch(() => { });
    }

    this._cancelPendingNavScan();
    this.decisionCache.clear();
    const mode = this.session.mode;
    const enabled = this.session.enabled;
    this.session = createInitialSession({ enabled, mode, query, busy: true });
    await this.persistAndNotify({ persist: false });

    try {
      const model = await this.getModelProvider(this.settings);
      if (mode === UI_MODES.CURRENT_SITE) {
        return await this._startCurrentSiteFlow(model);
      }
      return await this._startSearchSiteFlow(model);
    } catch (err) {
      this.session.busy = false;
      this.session.status = SESSION_STATES.ERROR;
      this.session.error = err?.message || "Failed to process query.";
      return this.persistAndNotify();
    }
  }

  async _startCurrentSiteFlow(model) {
    const activeTab = await this.tabController.getActiveTab();
    if (!activeTab?.id || !activeTab?.url?.startsWith("http")) {
      throw new Error("Open an active website tab first before using Current Website mode.");
    }
    const origin = getOrigin(activeTab.url);
    const hostname = extractHostname(activeTab.url);
    this.session.targetTabId = activeTab.id;
    this.session.selectedSite = {
      id: "current-tab",
      name: activeTab.title || hostname,
      url: activeTab.url,
      domain: hostname,
      description: "Active browser tab",
      verificationSource: isOfficialIndianGovUrl(activeTab.url) ? "domain_verified" : "curated_db",
      verifiedLive: true
    };
    this.session.allowedOrigins = origin ? [origin] : [];
    this.session.lastValidUrl = activeTab.url;
    this.session.lastValidTitle = activeTab.title || hostname;

    const assessment = await model.assessQuery({
      query: this.session.query,
      mode: this.session.mode,
      currentSite: { url: activeTab.url, title: activeTab.title, hostname },
      context: this.session.context
    });
    this.session.context = { ...this.session.context, ...assessment.clarifiedContext };

    if (!assessment.sufficient && assessment.questions.length > 0) {
      this.session.busy = false;
      this.session.status = SESSION_STATES.CLARIFYING;
      this.session.clarifyingQuestions = assessment.questions;
      return this.persistAndNotify();
    }

    return this._buildPlanForTargetTab(model);
  }

  async _startSearchSiteFlow(model) {
    const previewMatches = await findAndVerifyOfficialSites({
      sitesDb: this.sitesDb,
      query: this.session.query,
      context: this.session.context,
      verifyLive: false,
      limit: 5
    });

    const assessment = await model.assessQuery({
      query: this.session.query,
      mode: this.session.mode,
      context: this.session.context,
      candidateSites: previewMatches
    });
    this.session.context = { ...this.session.context, ...assessment.clarifiedContext };

    if (!assessment.sufficient && assessment.questions.length > 0) {
      this.session.busy = false;
      this.session.status = SESSION_STATES.CLARIFYING;
      this.session.clarifyingQuestions = assessment.questions;
      return this.persistAndNotify();
    }

    const searchQuery = assessment.siteQueryHint || this.session.query;
    return this._resolveOfficialSites(model, searchQuery);
  }

  async _resolveOfficialSites(model, effectiveQuery) {
    const sites = await findAndVerifyOfficialSites({
      sitesDb: this.sitesDb,
      query: effectiveQuery,
      context: this.session.context,
      modelProvider: model,
      fetchImpl: this.fetchImpl,
      verifyLive: true,
      limit: 5
    });
    this.session.busy = false;
    this.session.candidateSites = sites;
    this.session.status = SESSION_STATES.SELECTING_SITE;
    return this.persistAndNotify();
  }

  async answerClarification(answers) {
    await this.init();
    if (this.session.status !== SESSION_STATES.CLARIFYING) {
      return this.getSnapshot();
    }

    if (typeof answers === "string") {
      this.session.context = { ...this.session.context, details: answers.trim() };
    } else if (answers && typeof answers === "object") {
      for (const [k, v] of Object.entries(answers)) {
        const clean = String(v || "").trim();
        if (clean) this.session.context[k] = clean;
      }
    }

    this.session.clarifyingQuestions = [];
    this.session.busy = true;
    this.session.error = null;
    await this.persistAndNotify({ persist: false });

    try {
      const model = await this.getModelProvider(this.settings);
      if (this.session.mode === UI_MODES.SEARCH_SITE && !this.session.selectedSite) {
        return await this._resolveOfficialSites(model, this.session.query);
      }
      return await this._buildPlanForTargetTab(model);
    } catch (err) {
      this.session.busy = false;
      this.session.status = SESSION_STATES.ERROR;
      this.session.error = err?.message || "Failed to continue after clarification.";
      return this.persistAndNotify();
    }
  }

  async selectSite(siteId) {
    await this.init();
    const site = (this.session.candidateSites || []).find((s) => s.id === siteId);
    if (!site) {
      this.session.error = "Selected website was not found in verified list.";
      return this.persistAndNotify();
    }
    if (!isOfficialIndianGovUrl(site.url)) {
      this.session.error = "Blocked non-official website URL.";
      return this.persistAndNotify();
    }

    this.session.selectedSite = site;
    this.session.busy = true;
    this.session.error = null;
    await this.persistAndNotify({ persist: false });

    try {
      const tab = await this.tabController.openTab(site.url);
      this.session.targetTabId = tab.id;
      const origin = getOrigin(site.url);
      this.session.allowedOrigins = origin ? [origin] : [];
      this.session.lastValidUrl = tab.url || site.url;
      this.session.lastValidTitle = tab.title || site.name;

      await this.tabController.waitForTabLoad(tab.id).catch(() => { });
      const model = await this.getModelProvider(this.settings);
      return await this._buildPlanForTargetTab(model);
    } catch (err) {
      this.session.busy = false;
      this.session.status = SESSION_STATES.ERROR;
      this.session.error = err?.message || "Failed to open site or build plan.";
      return this.persistAndNotify();
    }
  }

  async _buildPlanForTargetTab(model) {
    let pageSummary = null;
    if (this.session.targetTabId) {
      const dom = await this.tabController.scanDom(this.session.targetTabId).catch(() => null);
      if (dom) {
        pageSummary = { url: dom.url, title: dom.title, headings: dom.headings };
      }
    }
    const plan = await model.createActionPlan({
      query: this.session.query,
      context: this.session.context,
      site: this.session.selectedSite,
      pageSummary
    });
    this.session.busy = false;
    this.session.plan = plan;
    this.session.currentStepIndex = 0;
    this.session.status = SESSION_STATES.CONFIRMING_PLAN;
    return this.persistAndNotify();
  }

  async confirmPlan() {
    await this.init();
    if (!this.session.plan) return this.getSnapshot();
    this.session.status = SESSION_STATES.GUIDING;
    this.session.currentStepIndex = 0;
    this.session.recovery = null;
    this.session.error = null;
    return this.runGuidanceStep();
  }

  async cancelPlan() {
    await this.init();
    if (this.session.targetTabId) {
      await this.tabController.clearHighlight(this.session.targetTabId).catch(() => { });
    }
    this.session.plan = null;
    this.session.currentGuide = null;
    this.session.status =
      this.session.mode === UI_MODES.SEARCH_SITE && this.session.candidateSites.length > 0
        ? SESSION_STATES.SELECTING_SITE
        : SESSION_STATES.IDLE;
    return this.persistAndNotify();
  }

  _extractRelevanceTerms() {
    const stopWords = new Set([
      "the", "and", "for", "with", "how", "what", "from", "this", "that", "want", "need", "help", "please", "into", "onto", "your", "you"
    ]);
    const step = this.session.plan?.steps?.[this.session.currentStepIndex];
    const text = [
      this.session.query || "",
      Object.values(this.session.context || {}).join(" "),
      step?.title || "",
      step?.description || ""
    ]
      .join(" ")
      .toLowerCase();
    const tokens = text.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((t) => t.length >= 3 && !stopWords.has(t));
    return Array.from(new Set(tokens)).slice(0, 18);
  }

  async runGuidanceStep() {
    await this.init();
    if (!this.session.enabled || !this.session.targetTabId) {
      return this.getSnapshot();
    }
    if (
      this.session.status !== SESSION_STATES.GUIDING &&
      this.session.status !== SESSION_STATES.OFF_TRACK_ON_SITE
    ) {
      return this.getSnapshot();
    }

    const seq = ++this.guidanceSeq;
    const isRecovery = this.session.status === SESSION_STATES.OFF_TRACK_ON_SITE;
    const relevanceTerms = this._extractRelevanceTerms();
    this.session.busy = true;
    await this.persistAndNotify({ persist: false });

    try {
      const filteredDom = await this.tabController.scanDom(this.session.targetTabId, {
        relevanceTerms,
        isRecovery
      });
      if (seq !== this.guidanceSeq) return this.getSnapshot();
      if (!filteredDom) {
        throw new Error("Could not read interactive controls from the active page.");
      }

      if (this.session.status === SESSION_STATES.GUIDING && filteredDom.url) {
        this.session.lastValidUrl = filteredDom.url;
        this.session.lastValidTitle = filteredDom.title || this.session.lastValidTitle;
        const origin = getOrigin(filteredDom.url);
        if (origin && !this.session.allowedOrigins.includes(origin) && isOfficialIndianGovUrl(filteredDom.url)) {
          this.session.allowedOrigins.push(origin);
        }
      }

      let decision = null;

      let isBlocker = false;
      if (!isRecovery && filteredDom.blockingCover?.closeTargetId) {
        const blockerEl = (filteredDom.elements || []).find(
          (e) => e.id === filteredDom.blockingCover.closeTargetId
        );
        if (blockerEl) {
          isBlocker = true;
          decision = {
            status: "guide",
            targetId: blockerEl.id,
            actionType: "click",
            instruction: `Close this popup notice ("${blockerEl.label || "Close"}") to continue.`
          };
        }
      }

      const PRIMARY_DOM_LIMIT = 28;
      const allElements = filteredDom.elements || [];
      const primaryDom =
        !isRecovery && allElements.length > PRIMARY_DOM_LIMIT
          ? { ...filteredDom, elements: allElements.slice(0, PRIMARY_DOM_LIMIT) }
          : filteredDom;

      const cacheKey = !isRecovery ? this._buildDomCacheKey(filteredDom) : "";
      if (!decision && cacheKey && this.decisionCache.has(cacheKey)) {
        decision = this.decisionCache.get(cacheKey);
      }

      if (!decision) {
        const model = await this.getModelProvider(this.settings);
        decision = await model.decideNextAction({
          query: this.session.query,
          context: this.session.context,
          plan: this.session.plan,
          currentStepIndex: this.session.currentStepIndex,
          filteredDom: primaryDom,
          history: this.session.history,
          recoveryContext: isRecovery ? this.session.recovery : undefined
        });
        if (seq !== this.guidanceSeq) return this.getSnapshot();

        if (!isRecovery && allElements.length > PRIMARY_DOM_LIMIT && (decision.status === "uncertain" || !decision.targetId)) {
          decision = await model.decideNextAction({
            query: this.session.query,
            context: this.session.context,
            plan: this.session.plan,
            currentStepIndex: this.session.currentStepIndex,
            filteredDom,
            history: this.session.history
          });
          if (seq !== this.guidanceSeq) return this.getSnapshot();
        }

        if (!isRecovery && cacheKey && decision.status !== "uncertain") {
          if (this.decisionCache.size >= 25) this.decisionCache.clear();
          this.decisionCache.set(cacheKey, decision);
        }
      }

      this.session.busy = false;
      this.session.error = null;

      if (decision.status === "complete") {
        await this.tabController.clearHighlight(this.session.targetTabId).catch(() => { });
        this.session.status = SESSION_STATES.COMPLETED;
        this.session.currentGuide = null;
        this.session.recovery = null;
        return this.persistAndNotify();
      }

      if (!isRecovery && Number.isInteger(decision.stepIndex)) {
        const maxIdx = Math.max(0, (this.session.plan?.steps?.length || 1) - 1);
        this.session.currentStepIndex = Math.max(0, Math.min(decision.stepIndex, maxIdx));
      }

      const targetEl = (filteredDom.elements || []).find((e) => e.id === decision.targetId) || null;
      this.session.currentGuide = {
        targetId: targetEl ? targetEl.id : null,
        targetLabel: targetEl?.label || "",
        actionType: decision.actionType,
        instruction: decision.instruction,
        sensitivity: targetEl?.sensitivity || "normal",
        isRecovery,
        isBlocker
      };

      if (targetEl) {
        const stepNum = this.session.currentStepIndex + 1;
        const totalSteps = this.session.plan?.steps?.length || 1;
        const stepLabel = isRecovery ? "Return to Task" : `Step ${stepNum} of ${totalSteps}`;
        await this.tabController.highlightTarget(this.session.targetTabId, {
          targetId: targetEl.id,
          actionType: decision.actionType,
          instruction: decision.instruction,
          sensitivity: targetEl.sensitivity || "normal",
          stepLabel,
          isRecovery
        });
      } else {
        await this.tabController.clearHighlight(this.session.targetTabId).catch(() => { });
      }

      return this.persistAndNotify();
    } catch (err) {
      this.session.busy = false;
      this.session.error = err?.message || "Failed to analyze current page.";
      return this.persistAndNotify();
    }
  }

  async handleUserInteraction({ tabId, pwId, tag, href, label, eventKind }) {
    await this.init();
    if (!this.session.enabled || tabId !== this.session.targetTabId) return;
    if (
      this.session.status !== SESSION_STATES.GUIDING &&
      this.session.status !== SESSION_STATES.OFF_TRACK_ON_SITE
    ) {
      return;
    }

    const expectedId = this.session.currentGuide?.targetId;

    if (eventKind === "focus_input" && pwId && pwId === expectedId) {
      return;
    }

    if (expectedId && pwId && pwId === expectedId) {
      this._cancelPendingNavScan();
      this.pendingOffTrack = null;
      this.session.history.push({
        stepIndex: this.session.currentStepIndex,
        instruction: this.session.currentGuide.instruction,
        targetLabel: label || this.session.currentGuide.targetLabel,
        outcome: this.session.status === SESSION_STATES.OFF_TRACK_ON_SITE ? "recovered" : "completed"
      });

      if (this.session.status === SESSION_STATES.OFF_TRACK_ON_SITE) {
        this.session.status = SESSION_STATES.GUIDING;
        this.session.recovery = null;
      } else if (
        !this.session.currentGuide?.isBlocker &&
        this.session.plan?.steps &&
        this.session.currentStepIndex < this.session.plan.steps.length - 1
      ) {
        this.session.currentStepIndex += 1;
      }

      const isNavLink =
        eventKind === "click" &&
        typeof href === "string" &&
        href.trim() &&
        !href.startsWith("#") &&
        !href.startsWith("javascript:");
      if (isNavLink) {
        this.pendingNavTimer = setTimeout(() => {
          this.pendingNavTimer = null;
          this.runGuidanceStep().catch(() => { });
        }, 180);
        return;
      }

      await this.runGuidanceStep();
      return;
    }

    if (eventKind === "click" && expectedId && pwId && pwId !== expectedId) {
      this.pendingOffTrack = {
        clickedPwId: pwId,
        clickedLabel: label || tag || "another option",
        expectedPwId: expectedId
      };
      this.session.status = SESSION_STATES.OFF_TRACK_ON_SITE;
      this.session.recovery = {
        offTrackReason: `You clicked "${this.pendingOffTrack.clickedLabel}" instead of the guided option.`,
        lastValidUrl: this.session.lastValidUrl,
        lastValidTitle: this.session.lastValidTitle
      };
      this.session.history.push({
        stepIndex: this.session.currentStepIndex,
        instruction: this.session.currentGuide?.instruction || "",
        targetLabel: this.pendingOffTrack.clickedLabel,
        outcome: "off_track_click"
      });
      await this.runGuidanceStep();
    }
  }

  async handlePageMutated({ tabId, url }) {
    await this.init();
    if (!this.session.enabled || tabId !== this.session.targetTabId) return;
    if (
      this.session.status !== SESSION_STATES.GUIDING &&
      this.session.status !== SESSION_STATES.OFF_TRACK_ON_SITE
    ) {
      return;
    }
    if (
      this.session.status === SESSION_STATES.OFF_TRACK_ON_SITE &&
      url &&
      this.session.lastValidUrl &&
      this._urlsMatchPath(url, this.session.lastValidUrl) &&
      !this.pendingOffTrack
    ) {
      this.session.status = SESSION_STATES.GUIDING;
      this.session.recovery = null;
    }
    this.pendingOffTrack = null;
    await this.runGuidanceStep();
  }

  async handleTabActivated(tabId, url) {
    await this.init();
    if (!this.session.enabled || !this.session.targetTabId) return;
    if (
      this.session.status !== SESSION_STATES.GUIDING &&
      this.session.status !== SESSION_STATES.OFF_TRACK_ON_SITE &&
      this.session.status !== SESSION_STATES.AWAY_FROM_SITE
    ) {
      return;
    }

    if (tabId !== this.session.targetTabId) {
      if (this.session.status !== SESSION_STATES.AWAY_FROM_SITE) {
        this.session.previousStatusBeforeAway = this.session.status;
        this.session.status = SESSION_STATES.AWAY_FROM_SITE;
        this.session.recovery = {
          offTrackReason: `You switched away from ${this.session.selectedSite?.name || "the official website"}. Progress is saved in memory.`,
          lastValidUrl: this.session.lastValidUrl,
          lastValidTitle: this.session.lastValidTitle
        };
        await this.persistAndNotify();
      }
      return;
    }

    if (this.session.status === SESSION_STATES.AWAY_FROM_SITE && this._isAllowedUrl(url)) {
      this.session.status = this.session.previousStatusBeforeAway || SESSION_STATES.GUIDING;
      this.session.previousStatusBeforeAway = null;
      this.session.recovery = null;
      await this.runGuidanceStep();
    }
  }

  async handleTabUpdated(tabId, changeInfo, tab) {
    await this.init();
    if (!this.session.enabled || tabId !== this.session.targetTabId) return;
    if (changeInfo.status === "loading") {
      this._cancelPendingNavScan();
      this.guidanceSeq += 1;
    }
    if (changeInfo.status !== "complete" && !changeInfo.url) return;

    const currentUrl = tab?.url || changeInfo.url || "";
    if (!currentUrl) return;

    if (
      this.session.status === SESSION_STATES.GUIDING ||
      this.session.status === SESSION_STATES.OFF_TRACK_ON_SITE ||
      this.session.status === SESSION_STATES.AWAY_FROM_SITE
    ) {
      if (!this._isAllowedUrl(currentUrl)) {
        if (this.session.status !== SESSION_STATES.AWAY_FROM_SITE) {
          this.session.previousStatusBeforeAway = this.session.status;
        }
        this.session.status = SESSION_STATES.AWAY_FROM_SITE;
        this.session.recovery = {
          offTrackReason: `You navigated away to ${extractHostname(currentUrl) || "another page"}. Progress is saved in memory.`,
          lastValidUrl: this.session.lastValidUrl,
          lastValidTitle: this.session.lastValidTitle
        };
        await this.persistAndNotify();
        return;
      }

      if (this.session.status === SESSION_STATES.AWAY_FROM_SITE) {
        this.session.status = this.session.previousStatusBeforeAway || SESSION_STATES.GUIDING;
        this.session.previousStatusBeforeAway = null;
        this.session.recovery = null;
      } else if (
        this.session.status === SESSION_STATES.OFF_TRACK_ON_SITE &&
        this._urlsMatchPath(currentUrl, this.session.lastValidUrl)
      ) {
        this.session.status = SESSION_STATES.GUIDING;
        this.session.recovery = null;
      }

      if (changeInfo.status === "complete") {
        this.pendingOffTrack = null;
        await this.runGuidanceStep();
      }
    }
  }

  handleChildTabCreated(openerTabId, newTab) {
    if (!this.session.enabled || openerTabId !== this.session.targetTabId) return;
    const url = newTab?.pendingUrl || newTab?.url || "";
    if (url && isOfficialIndianGovUrl(url)) {
      const origin = getOrigin(url);
      if (origin && !this.session.allowedOrigins.includes(origin)) {
        this.session.allowedOrigins.push(origin);
      }
      this.session.targetTabId = newTab.id;
      this.persistAndNotify();
    }
  }

  async returnToTask() {
    await this.init();
    if (!this.session.targetTabId && !this.session.lastValidUrl) return this.getSnapshot();
    await this.tabController.focusTab(this.session.targetTabId, this.session.lastValidUrl);
    if (this.session.status === SESSION_STATES.AWAY_FROM_SITE) {
      this.session.status = this.session.previousStatusBeforeAway || SESSION_STATES.GUIDING;
      this.session.previousStatusBeforeAway = null;
      this.session.recovery = null;
    }
    return this.runGuidanceStep();
  }

  async advanceStepManual() {
    await this.init();
    if (this.session.plan?.steps && this.session.currentStepIndex < this.session.plan.steps.length - 1) {
      this.session.currentStepIndex += 1;
      return this.runGuidanceStep();
    }
    if (this.session.targetTabId) {
      await this.tabController.clearHighlight(this.session.targetTabId).catch(() => { });
    }
    this.session.status = SESSION_STATES.COMPLETED;
    this.session.currentGuide = null;
    return this.persistAndNotify();
  }

  async resetTask() {
    await this.init();
    this._cancelPendingNavScan();
    this.decisionCache.clear();
    if (this.session.targetTabId) {
      await this.tabController.clearHighlight(this.session.targetTabId).catch(() => { });
    }
    this.session = createInitialSession({
      enabled: this.session.enabled,
      mode: this.session.mode
    });
    return this.persistAndNotify();
  }

  async closeExtension() {
    await this.init();
    this._cancelPendingNavScan();
    this.decisionCache.clear();
    if (this.session.targetTabId) {
      await this.tabController.clearHighlight(this.session.targetTabId).catch(() => { });
    }
    this.session = createInitialSession({
      enabled: false,
      mode: this.session.mode
    });
    return this.persistAndNotify();
  }

  _isAllowedUrl(url) {
    if (!url) return false;
    const origin = getOrigin(url);
    if (this.session.allowedOrigins.includes(origin)) return true;
    return isOfficialIndianGovUrl(url);
  }

  _urlsMatchPath(a, b) {
    try {
      const ua = new URL(a);
      const ub = new URL(b);
      return ua.origin === ub.origin && ua.pathname === ub.pathname;
    } catch {
      return a === b;
    }
  }
}
