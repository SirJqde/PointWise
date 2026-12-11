import { describe, expect, it } from "vitest";
import { validateVoiceModelOutput } from "../../extension/src/voice/validator.js";

describe("validateVoiceModelOutput", () => {
  const sentIds = new Set(["pw-1", "pw-2", "pw-submit"]);

  it("accepts valid contract output matching a sent element_id", () => {
    const res = validateVoiceModelOutput(
      {
        element_id: "pw-1",
        instruction_text: "Click Apply for BMTC Bus Pass.",
        on_screen_label: "Apply for BMTC Bus Pass",
        confidence: 0.92,
        extraIgnoredField: "should not carry over"
      },
      sentIds
    );

    expect(res).toEqual({
      ok: true,
      output: {
        element_id: "pw-1",
        instruction_text: "Click Apply for BMTC Bus Pass.",
        on_screen_label: "Apply for BMTC Bus Pass",
        confidence: 0.92
      }
    });
  });

  it("accepts null element_id when model finds no match", () => {
    const res = validateVoiceModelOutput(
      {
        element_id: null,
        instruction_text: "No matching control found.",
        on_screen_label: "",
        confidence: 0.1
      },
      sentIds
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.output.element_id).toBeNull();
  });

  it("rejects any unknown or hallucinated element_id", () => {
    const res = validateVoiceModelOutput(
      {
        element_id: "pw-999",
        instruction_text: "Click hidden button.",
        on_screen_label: "Hidden",
        confidence: 0.9
      },
      sentIds
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("unknown_element_id");
  });

  it("rejects out-of-range confidence and malformed payloads", () => {
    expect(validateVoiceModelOutput(null, sentIds).ok).toBe(false);
    expect(
      validateVoiceModelOutput(
        { element_id: "pw-1", instruction_text: "x", on_screen_label: "x", confidence: 1.5 },
        sentIds
      ).ok
    ).toBe(false);
  });
});
