import { createVoiceConfig, type SupportedVoiceLanguage } from "./config.js";
import { VOICE_EVAL_CASES, VOICE_EVAL_ELEMENTS, type VoiceEvalCase } from "./eval-data.js";
import { filterTranscriptForPrivacy } from "./privacy.js";
import { StubVoiceModelProvider } from "./stub-model.js";
import type { ModelProvider, VoiceModelOutput } from "./types.js";
import { validateVoiceModelOutput } from "./validator.js";

export interface VoiceEvalRecord {
  readonly id: string;
  readonly expectedPhrase: string;
  readonly heard: string;
  readonly expectedElementId: string | null;
  readonly matchedElementId: string | null;
  readonly passed: boolean;
  readonly note?: string;
}

export interface VoiceEvalSummary {
  readonly total: number;
  readonly completed: number;
  readonly passedCount: number;
  readonly isFinished: boolean;
  readonly results: readonly VoiceEvalRecord[];
}

/**
 * Dev-only in-memory evaluator for the 15 English phrases.
 * Never writes transcripts, audio, or results to storage, disk, or console.
 */
export class VoiceEvalRunner {
  private readonly lang: SupportedVoiceLanguage;
  private readonly cases: readonly VoiceEvalCase[];
  private readonly model: ModelProvider;
  private readonly sentIds: ReadonlySet<string>;
  private currentIndex = 0;
  private results: VoiceEvalRecord[] = [];

  constructor(
    model: ModelProvider = new StubVoiceModelProvider(),
    cases: readonly VoiceEvalCase[] = VOICE_EVAL_CASES,
    lang: SupportedVoiceLanguage = createVoiceConfig("en-IN").lang
  ) {
    this.model = model;
    this.cases = cases;
    this.lang = lang;
    this.sentIds = new Set(VOICE_EVAL_ELEMENTS.map((el) => el.element_id));
  }

  public getCurrentCase(): VoiceEvalCase | null {
    return this.currentIndex < this.cases.length ? this.cases[this.currentIndex] : null;
  }

  public getCurrentIndex(): number {
    return this.currentIndex;
  }

  public async recordHeard(rawHeard: string, precomputedOutput?: VoiceModelOutput): Promise<VoiceEvalRecord | null> {
    const activeCase = this.getCurrentCase();
    if (!activeCase) return null;

    const filtered = filterTranscriptForPrivacy(rawHeard, this.lang);
    if (!filtered.ok) {
      const blockedRecord: VoiceEvalRecord = {
        id: activeCase.id,
        expectedPhrase: activeCase.phrase,
        heard: filtered.reason === "sensitive_id" ? "[discarded: sensitive ID]" : "",
        expectedElementId: activeCase.canned.element_id,
        matchedElementId: null,
        passed: false,
        note: filtered.userMessage
      };
      this.results = [...this.results, blockedRecord];
      this.currentIndex += 1;
      return blockedRecord;
    }

    const rawOutput =
      precomputedOutput ??
      (await this.model.suggest({
        lang: this.lang,
        transcript: filtered.transcript,
        elements: VOICE_EVAL_ELEMENTS
      }));

    const validated = validateVoiceModelOutput(rawOutput, this.sentIds, this.lang);
    const matchedId = validated.ok ? validated.output.element_id : null;
    const passed = validated.ok && matchedId === activeCase.canned.element_id;

    const record: VoiceEvalRecord = {
      id: activeCase.id,
      expectedPhrase: activeCase.phrase,
      heard: filtered.transcript,
      expectedElementId: activeCase.canned.element_id,
      matchedElementId: matchedId,
      passed,
      ...(validated.ok ? {} : { note: validated.error })
    };

    this.results = [...this.results, record];
    this.currentIndex += 1;
    return record;
  }

  public skipCurrent(): VoiceEvalRecord | null {
    const activeCase = this.getCurrentCase();
    if (!activeCase) return null;
    const record: VoiceEvalRecord = {
      id: activeCase.id,
      expectedPhrase: activeCase.phrase,
      heard: "(skipped)",
      expectedElementId: activeCase.canned.element_id,
      matchedElementId: null,
      passed: false
    };
    this.results = [...this.results, record];
    this.currentIndex += 1;
    return record;
  }

  public getSummary(): VoiceEvalSummary {
    const passedCount = this.results.filter((r) => r.passed).length;
    return {
      total: this.cases.length,
      completed: this.results.length,
      passedCount,
      isFinished: this.currentIndex >= this.cases.length,
      results: this.results
    };
  }

  public restart(): void {
    this.currentIndex = 0;
    this.results = [];
  }
}
