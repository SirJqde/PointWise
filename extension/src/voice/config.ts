export type SupportedVoiceLanguage = "en-IN";

export const SUPPORTED_VOICE_LANGUAGES: readonly SupportedVoiceLanguage[] = ["en-IN"] as const;

export const DEFAULT_VOICE_LANGUAGE: SupportedVoiceLanguage = "en-IN";

export interface VoiceLanguageConfig {
  readonly lang: SupportedVoiceLanguage;
}

/**
 * Creates the single immutable voice language configuration shared across
 * speech input (STT), model prompt construction, and speech output (TTS).
 */
export function createVoiceConfig(lang: SupportedVoiceLanguage = DEFAULT_VOICE_LANGUAGE): VoiceLanguageConfig {
  const resolved: SupportedVoiceLanguage = SUPPORTED_VOICE_LANGUAGES.includes(lang)
    ? lang
    : DEFAULT_VOICE_LANGUAGE;
  return Object.freeze({ lang: resolved });
}
