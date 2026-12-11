import { DEFAULT_VOICE_LANGUAGE, type SupportedVoiceLanguage } from "./config.js";

export interface VoiceUiStrings {
  panel: {
    brand: string;
    offTitle: string;
    offDetail: string;
    tabCurrent: string;
    tabSearch: string;
    queryTitle: string;
    queryPlaceholder: string;
    guideButton: string;
    footerPrivacy: string;
  };
  voice: {
    sectionTitle: string;
    holdOrTapToSpeak: string;
    listeningPrompt: string;
    processingPrompt: string;
    speakingPrompt: string;
    stopSpeaking: string;
    states: {
      idle: string;
      listening: string;
      processing: string;
      speaking: string;
      error: string;
    };
    fallbackLabel: string;
    fallbackPlaceholder: string;
    fallbackSubmit: string;
    privacyBlockedId: string;
    emptyTranscript: string;
    micUnavailable: string;
    micDenied: string;
    micPromptNeedsTab: string;
    openMicTabButton: string;
    retryVoiceButton: string;
    suggestionHeading: string;
    confidenceLabel: string;
    noMatchMessage: string;
    advisoryNote: string;
  };
  micTab: {
    title: string;
    description: string;
    grantButton: string;
    grantedMessage: string;
    deniedMessage: string;
    unsupportedMessage: string;
  };
  eval: {
    toggleLabel: string;
    title: string;
    progressLabel: string;
    expectedLabel: string;
    heardLabel: string;
    speakPhraseHint: string;
    typedCheckPlaceholder: string;
    runPhraseButton: string;
    skipButton: string;
    restartButton: string;
    memoryOnlyNote: string;
    summaryHeading: string;
  };
}

export const VOICE_STRINGS: Record<SupportedVoiceLanguage, VoiceUiStrings> = {
  "en-IN": {
    panel: {
      brand: "PointWise",
      offTitle: "PointWise is off.",
      offDetail: "Switch it on above to get step-by-step guidance.",
      tabCurrent: "Current Website",
      tabSearch: "Search Website",
      queryTitle: "What would you like to do?",
      queryPlaceholder: "e.g. Apply for a student bus pass in Bengaluru",
      guideButton: "Guide me",
      footerPrivacy: "You stay in control — no auto-clicking or auto-typing."
    },
    voice: {
      sectionTitle: "Voice Assist (en-IN)",
      holdOrTapToSpeak: "Hold or tap to speak",
      listeningPrompt: "Listening (en-IN)… release or tap again to stop",
      processingPrompt: "Finding the right control locally…",
      speakingPrompt: "Reading guidance aloud…",
      stopSpeaking: "Stop audio",
      states: {
        idle: "Ready",
        listening: "Listening",
        processing: "Thinking",
        speaking: "Speaking",
        error: "Attention needed"
      },
      fallbackLabel: "Type your voice request instead",
      fallbackPlaceholder: "Type what you want to find on this page",
      fallbackSubmit: "Ask locally",
      privacyBlockedId:
        "That sounded like an ID or long number (such as Aadhaar). PointWise discarded it for your privacy — please ask without reading ID numbers.",
      emptyTranscript: "Nothing was heard. Try speaking again or type your request below.",
      micUnavailable: "Browser speech input is unavailable here. Use the text box below instead.",
      micDenied: "Microphone access was blocked. Allow the mic in browser settings or type below.",
      micPromptNeedsTab:
        "This side panel cannot display the microphone prompt directly. Open a quick tab once to grant microphone permission, then return and retry.",
      openMicTabButton: "Allow Mic in Tab",
      retryVoiceButton: "Retry Mic",
      suggestionHeading: "Suggested step",
      confidenceLabel: "Confidence",
      noMatchMessage: "No matching control was found among the current page labels.",
      advisoryNote: "Suggestion only — click or type on the portal yourself."
    },
    micTab: {
      title: "Enable Microphone for PointWise",
      description:
        "Chrome side panels sometimes hide the microphone permission dialog. Grant microphone access once on this extension page, then close this tab and retry Voice Assist in the side panel.",
      grantButton: "Request Microphone Access",
      grantedMessage: "Microphone permission granted! You can close this tab and click Retry Mic in PointWise.",
      deniedMessage: "Microphone permission was denied. Check Chrome site settings for this extension or use typed fallback.",
      unsupportedMessage: "Microphone capture (getUserMedia) is not supported in this browser."
    },
    eval: {
      toggleLabel: "Dev Voice Eval (15 phrases)",
      title: "In-Memory Voice Eval (15 Phrases)",
      progressLabel: "Phrase",
      expectedLabel: "Prompt to speak",
      heardLabel: "Heard",
      speakPhraseHint: "Use Hold/Tap to Speak above for this phrase, or test a typed simulation below.",
      typedCheckPlaceholder: "Optional: simulate heard phrase",
      runPhraseButton: "Test typed phrase",
      skipButton: "Next phrase",
      restartButton: "Restart eval",
      memoryOnlyNote: "In-memory only — nothing is saved to storage, files, or logs.",
      summaryHeading: "Eval complete"
    }
  }
};

export function getVoiceStrings(lang: SupportedVoiceLanguage = DEFAULT_VOICE_LANGUAGE): VoiceUiStrings {
  return VOICE_STRINGS[lang] || VOICE_STRINGS[DEFAULT_VOICE_LANGUAGE];
}
