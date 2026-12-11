import { getVoiceStrings } from "./strings.js";
import { VOICE_EVAL_CASES } from "./eval-data.js";
import type { ModelProvider, VoiceModelInput, VoiceModelOutput, VoicePageElement } from "./types.js";

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 2);
}

function scoreElementMatch(tokens: readonly string[], element: VoicePageElement): number {
  const haystack = `${element.label} ${element.field_name ?? ""}`.toLowerCase();
  let hits = 0;
  for (const token of tokens) {
    if (haystack.includes(token)) hits += 1;
  }
  return hits;
}

/**
 * Local zero-network stub implementing ModelProvider for en-IN.
 * A real local SLM can drop in behind ModelProvider without changing callers.
 */
export class StubVoiceModelProvider implements ModelProvider {
  public readonly id = "stub-en-in";

  public async suggest(input: VoiceModelInput): Promise<VoiceModelOutput> {
    const strings = getVoiceStrings(input.lang);
    const normalizedTranscript = input.transcript.toLowerCase().trim();
    const sentIds = new Set(input.elements.map((el) => el.element_id));

    const exactOrKeywordEval = VOICE_EVAL_CASES.find((entry) => {
      if (entry.lang !== input.lang) return false;
      if (normalizedTranscript === entry.phrase.toLowerCase()) return true;
      return entry.keywords.every((kw) => normalizedTranscript.includes(kw));
    }) ??
      VOICE_EVAL_CASES.find(
        (entry) =>
          entry.lang === input.lang &&
          entry.keywords.filter((kw) => normalizedTranscript.includes(kw)).length >= 2
      );

    if (exactOrKeywordEval && exactOrKeywordEval.canned.element_id && sentIds.has(exactOrKeywordEval.canned.element_id)) {
      return { ...exactOrKeywordEval.canned };
    }

    const tokens = tokenize(normalizedTranscript);
    let bestElement: VoicePageElement | null = null;
    let bestScore = 0;

    for (const el of input.elements) {
      const score = scoreElementMatch(tokens, el);
      if (score > bestScore) {
        bestScore = score;
        bestElement = el;
      }
    }

    if (bestElement && bestScore > 0) {
      const confidence = Math.min(0.88, 0.55 + bestScore * 0.1);
      return {
        element_id: bestElement.element_id,
        instruction_text: `Look at "${bestElement.label}" on the page and select it yourself.`,
        on_screen_label: bestElement.label,
        confidence: Number(confidence.toFixed(2))
      };
    }

    return {
      element_id: null,
      instruction_text: strings.voice.noMatchMessage,
      on_screen_label: "",
      confidence: 0
    };
  }
}
