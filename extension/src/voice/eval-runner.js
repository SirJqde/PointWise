import { createVoiceConfig } from "./config.js";
import { VOICE_EVAL_CASES, VOICE_EVAL_ELEMENTS } from "./eval-data.js";
import { filterTranscriptForPrivacy } from "./privacy.js";
import { StubVoiceModelProvider } from "./stub-model.js";
import { validateVoiceModelOutput } from "./validator.js";
/**
 * Dev-only in-memory evaluator for the 15 English phrases.
 * Never writes transcripts, audio, or results to storage, disk, or console.
 */
export class VoiceEvalRunner {
    lang;
    cases;
    model;
    sentIds;
    currentIndex = 0;
    results = [];
    constructor(model = new StubVoiceModelProvider(), cases = VOICE_EVAL_CASES, lang = createVoiceConfig("en-IN").lang) {
        this.model = model;
        this.cases = cases;
        this.lang = lang;
        this.sentIds = new Set(VOICE_EVAL_ELEMENTS.map((el) => el.element_id));
    }
    getCurrentCase() {
        return this.currentIndex < this.cases.length ? this.cases[this.currentIndex] : null;
    }
    getCurrentIndex() {
        return this.currentIndex;
    }
    async recordHeard(rawHeard, precomputedOutput) {
        const activeCase = this.getCurrentCase();
        if (!activeCase)
            return null;
        const filtered = filterTranscriptForPrivacy(rawHeard, this.lang);
        if (!filtered.ok) {
            const blockedRecord = {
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
        const rawOutput = precomputedOutput ??
            (await this.model.suggest({
                lang: this.lang,
                transcript: filtered.transcript,
                elements: VOICE_EVAL_ELEMENTS
            }));
        const validated = validateVoiceModelOutput(rawOutput, this.sentIds, this.lang);
        const matchedId = validated.ok ? validated.output.element_id : null;
        const passed = validated.ok && matchedId === activeCase.canned.element_id;
        const record = {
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
    skipCurrent() {
        const activeCase = this.getCurrentCase();
        if (!activeCase)
            return null;
        const record = {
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
    getSummary() {
        const passedCount = this.results.filter((r) => r.passed).length;
        return {
            total: this.cases.length,
            completed: this.results.length,
            passedCount,
            isFinished: this.currentIndex >= this.cases.length,
            results: this.results
        };
    }
    restart() {
        this.currentIndex = 0;
        this.results = [];
    }
}
