import { SESSION_STATES, UI_MODES } from "./messages.js";

export function createDefaultUiState() {
  return {
    enabled: true,
    mode: UI_MODES.SEARCH_SITE,
    status: SESSION_STATES.IDLE,
    busy: false,
    activeTab: {
      id: null,
      url: "",
      hostname: "",
      title: "",
      isOfficialGov: false
    },
    query: "",
    clarifyingQuestions: [],
    context: {},
    candidateSites: [],
    selectedSite: null,
    plan: null,
    currentStepIndex: 0,
    currentGuide: null,
    recovery: null,
    history: [],
    error: null,
    settingsMeta: {
      provider: "groq",
      modelName: "llama-3.3-70b-versatile",
      hasApiKey: false,
      slmEndpoint: ""
    }
  };
}

export function buildUiSnapshot(session, settings, activeTabInfo) {
  const provider = settings?.provider || "groq";
  const hasApiKey =
    provider === "gemini"
      ? Boolean(settings?.geminiApiKey)
      : provider === "groq"
        ? Boolean(settings?.groqApiKey || settings?.apiKey)
        : false;
  return {
    enabled: Boolean(session.enabled),
    mode: session.mode || UI_MODES.SEARCH_SITE,
    status: session.status || SESSION_STATES.IDLE,
    busy: Boolean(session.busy),
    activeTab: activeTabInfo || createDefaultUiState().activeTab,
    query: session.query || "",
    clarifyingQuestions: Array.isArray(session.clarifyingQuestions) ? session.clarifyingQuestions : [],
    context: session.context || {},
    candidateSites: Array.isArray(session.candidateSites) ? session.candidateSites : [],
    selectedSite: session.selectedSite || null,
    plan: session.plan || null,
    currentStepIndex: Number(session.currentStepIndex || 0),
    currentGuide: session.currentGuide || null,
    recovery: session.recovery || null,
    history: Array.isArray(session.history) ? session.history.slice(-12) : [],
    error: session.error || null,
    settingsMeta: {
      provider,
      modelName: settings?.modelName || "llama-3.3-70b-versatile",
      hasApiKey,
      slmEndpoint: settings?.slmEndpoint || ""
    }
  };
}
