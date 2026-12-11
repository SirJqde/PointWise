import { DEFAULT_VOICE_LANGUAGE, type SupportedVoiceLanguage } from "./config.js";
import { getVoiceStrings } from "./strings.js";
import type { VoiceModelOutput } from "./types.js";

export type OutputValidationResult =
  | { readonly ok: true; readonly output: VoiceModelOutput }
  | {
      readonly ok: false;
      readonly reason: "invalid_shape" | "unknown_element_id" | "invalid_confidence";
      readonly error: string;
    };

/**
 * Validates the model JSON output contract and ensures any returned element_id
 * is strictly present in the set of element_ids sent for the current page.
 */
export function validateVoiceModelOutput(
  raw: unknown,
  sentElementIds: ReadonlySet<string> | ReadonlyArray<string>,
  lang: SupportedVoiceLanguage = DEFAULT_VOICE_LANGUAGE
): OutputValidationResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "invalid_shape", error: "Model output must be an object." };
  }

  const candidate = raw as Record<string, unknown>;
  const allowed = sentElementIds instanceof Set ? sentElementIds : new Set(sentElementIds);
  const strings = getVoiceStrings(lang);

  let elementId: string | null = null;
  if (candidate.element_id === null) {
    elementId = null;
  } else if (typeof candidate.element_id === "string") {
    const trimmedId = candidate.element_id.trim();
    if (!trimmedId || !allowed.has(trimmedId)) {
      return {
        ok: false,
        reason: "unknown_element_id",
        error: `Rejected unknown element_id "${trimmedId}".`
      };
    }
    elementId = trimmedId;
  } else {
    return {
      ok: false,
      reason: "invalid_shape",
      error: "element_id must be a string or null."
    };
  }

  const confidence = Number(candidate.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    return {
      ok: false,
      reason: "invalid_confidence",
      error: "confidence must be a finite number between 0 and 1."
    };
  }

  const instructionText =
    typeof candidate.instruction_text === "string" && candidate.instruction_text.trim()
      ? candidate.instruction_text.trim()
      : strings.voice.noMatchMessage;

  const onScreenLabel =
    typeof candidate.on_screen_label === "string" ? candidate.on_screen_label.trim() : "";

  return {
    ok: true,
    output: {
      element_id: elementId,
      instruction_text: instructionText,
      on_screen_label: onScreenLabel,
      confidence
    }
  };
}
