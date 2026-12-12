import { SESSION_STATES, UI_MODES } from "./messages.js";
import { LOCAL_MODES, LM_STUDIO_URL } from "../model/lm-studio-config.js";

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
      provider: "auto",
      modelName: "",
      hasApiKey: false,
      slmEndpoint: "",
      lmStudioBaseUrl: LM_STUDIO_URL,
      lmStudioModelId: ""
    }
  };
}

export function buildUiSnapshot(session, settings, activeTabInfo) {
  const provider = settings?.provider || "auto";
  const hasApiKey =
    provider === "gemini"
      ? Boolean(settings?.geminiApiKey)
      : provider === "groq"
        ? Boolean(settings?.groqApiKey || settings?.apiKey)
        : LOCAL_MODES.includes(provider) && Boolean(settings?.lmStudioApiKey);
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
      modelName: settings?.modelName || "",
      hasApiKey,
      slmEndpoint: settings?.slmEndpoint || "",
      primaryModelName: settings?.primaryModelName || (provider === "slm-local" ? settings?.modelName || "" : ""),
      lmStudioBaseUrl: settings?.lmStudioBaseUrl || LM_STUDIO_URL,
      lmStudioModelId: settings?.lmStudioModelId || "",
      lmStudioMaxTokens: settings?.lmStudioMaxTokens ?? 512,
      lmStudioContextTokens: settings?.lmStudioContextTokens ?? 4096,
      lmStudioHealthTimeoutMs: settings?.lmStudioHealthTimeoutMs ?? 4000,
      lmStudioTimeoutMs: settings?.lmStudioTimeoutMs ?? 60000,
      lmStudioMaxRetries: settings?.lmStudioMaxRetries ?? 1,
      lmStudioCooldownMs: settings?.lmStudioCooldownMs ?? 15000
    }
  };
}
