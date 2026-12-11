import { describe, expect, it } from "vitest";
import { VOICE_EVAL_CASES } from "../../extension/src/voice/eval-data.js";
import { VoiceEvalRunner } from "../../extension/src/voice/eval-runner.js";

describe("VoiceEvalRunner (in-memory 15-phrase helper)", () => {
  it("steps through all 15 phrases one at a time and computes pass count in memory", async () => {
    const runner = new VoiceEvalRunner();
    expect(runner.getSummary().total).toBe(15);

    for (let i = 0; i < VOICE_EVAL_CASES.length; i++) {
      const current = runner.getCurrentCase();
      expect(current?.id).toBe(VOICE_EVAL_CASES[i].id);
      if (i === 0) {
        await runner.recordHeard("My Aadhaar is 1234 5678 9012");
      } else {
        await runner.recordHeard(current!.phrase);
      }
    }

    expect(runner.getCurrentCase()).toBeNull();
    const summary = runner.getSummary();
    expect(summary.isFinished).toBe(true);
    expect(summary.completed).toBe(15);
    expect(summary.passedCount).toBe(14);
    expect(summary.results[0].heard).toBe("[discarded: sensitive ID]");
    expect(summary.results[0].passed).toBe(false);

    runner.restart();
    expect(runner.getSummary().completed).toBe(0);
    expect(runner.getCurrentCase()?.id).toBe("eval-01");
  });
});
