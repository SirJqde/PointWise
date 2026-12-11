export const SUPPORTED_VOICE_LANGUAGES = ["en-IN"];
export const DEFAULT_VOICE_LANGUAGE = "en-IN";
/**
 * Creates the single immutable voice language configuration shared across
 * speech input (STT), model prompt construction, and speech output (TTS).
 */
export function createVoiceConfig(lang = DEFAULT_VOICE_LANGUAGE) {
    const resolved = SUPPORTED_VOICE_LANGUAGES.includes(lang)
        ? lang
        : DEFAULT_VOICE_LANGUAGE;
    return Object.freeze({ lang: resolved });
}
