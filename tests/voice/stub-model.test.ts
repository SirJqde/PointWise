import { describe, expect, it } from "vitest";
import { VOICE_EVAL_CASES, VOICE_EVAL_ELEMENTS } from "../../extension/src/voice/eval-data.js";
import { StubVoiceModelProvider } from "../../extension/src/voice/stub-model.js";
import { validateVoiceModelOutput } from "../../extension/src/voice/validator.js";

describe("StubVoiceModelProvider", () => {
  const model = new StubVoiceModelProvider();
  const sentIds = new Set(VOICE_EVAL_ELEMENTS.map((e) => e.element_id));

  it("returns valid canned answers for all 15 English eval phrases", async () => {
    expect(VOICE_EVAL_CASES).toHaveLength(15);

    for (const item of VOICE_EVAL_CASES) {
      const raw = await model.suggest({
        lang: "en-IN",
        transcript: item.phrase,
        elements: VOICE_EVAL_ELEMENTS
      });
      const validated = validateVoiceModelOutput(raw, sentIds, "en-IN");
      expect(validated.ok).toBe(true);
      if (validated.ok) {
        expect(validated.output.element_id).toBe(item.canned.element_id);
        expect(validated.output.on_screen_label).toBe(item.canned.on_screen_label);
      }
    }
  });

  it("matches arbitrary page element labels locally without returning unknown IDs", async () => {
    const pageElements = [
      { element_id: "dom-10", label: "Apply for Ration Card", role: "link" },
      { element_id: "dom-11", label: "Contact Helpdesk", role: "button" }
    ];
    const raw = await model.suggest({
      lang: "en-IN",
      transcript: "I want to apply for a ration card",
      elements: pageElements
    });
    const validated = validateVoiceModelOutput(raw, new Set(["dom-10", "dom-11"]), "en-IN");
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.output.element_id).toBe("dom-10");
    }
  });

  it("returns element_id: null when no sent element matches", async () => {
    const raw = await model.suggest({
      lang: "en-IN",
      transcript: "Book a flight ticket",
      elements: [{ element_id: "dom-1", label: "Home" }]
    });
    expect(raw.element_id).toBeNull();
  });
});
