import { DEFAULT_VOICE_LANGUAGE, type SupportedVoiceLanguage } from "./config.js";
import { getVoiceStrings } from "./strings.js";
import type { VoicePageElement } from "./types.js";

export type TranscriptFilterResult =
  | { readonly ok: true; readonly transcript: string }
  | { readonly ok: false; readonly reason: "empty" | "sensitive_id"; readonly userMessage: string };

const CONTIGUOUS_LONG_DIGITS = /\d{6,}/;
const GROUPED_ID_DIGITS = /(?:\d[\s-]*){8,}/;
const PAN_PATTERN = /\b[A-Z]{5}\d{4}[A-Z]\b/i;

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Discards transcripts that look like ID numbers (e.g. 12-digit Aadhaar,
 * grouped long digit strings, or PAN) before they reach any model or UI state.
 */
export function filterTranscriptForPrivacy(
  rawTranscript: string,
  lang: SupportedVoiceLanguage = DEFAULT_VOICE_LANGUAGE
): TranscriptFilterResult {
  const strings = getVoiceStrings(lang);
  const cleaned = normalizeWhitespace(String(rawTranscript ?? ""));
  if (!cleaned) {
    return { ok: false, reason: "empty", userMessage: strings.voice.emptyTranscript };
  }

  if (
    CONTIGUOUS_LONG_DIGITS.test(cleaned) ||
    GROUPED_ID_DIGITS.test(cleaned) ||
    PAN_PATTERN.test(cleaned)
  ) {
    return {
      ok: false,
      reason: "sensitive_id",
      userMessage: strings.voice.privacyBlockedId
    };
  }

  return { ok: true, transcript: cleaned };
}

export interface UntrustedDomCandidate {
  id?: unknown;
  element_id?: unknown;
  label?: unknown;
  field_name?: unknown;
  name?: unknown;
  role?: unknown;
  tag?: unknown;
  value?: unknown;
  textContent?: unknown;
}

function cleanShortField(raw: unknown, maxLen = 120): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

/**
 * Extracts only element_id, label, field_name, and role from untrusted page elements.
 * Form values, documents, and raw page text are never copied.
 */
export function sanitizePageElements(
  rawElements: ReadonlyArray<UntrustedDomCandidate>
): VoicePageElement[] {
  const result: VoicePageElement[] = [];
  const seenIds = new Set<string>();

  for (const item of rawElements || []) {
    if (!item || typeof item !== "object") continue;
    const elementId = cleanShortField(item.element_id ?? item.id, 64);
    if (!elementId || seenIds.has(elementId)) continue;

    const label = cleanShortField(item.label);
    const fieldName = cleanShortField(item.field_name ?? item.name);
    if (!label && !fieldName) continue;

    const role = cleanShortField(item.role ?? item.tag, 32);
    seenIds.add(elementId);
    result.push({
      element_id: elementId,
      label: label || fieldName,
      ...(fieldName ? { field_name: fieldName } : {}),
      ...(role ? { role } : {})
    });
  }

  return result;
}
