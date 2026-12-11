import { describe, expect, it } from "vitest";
import { filterTranscriptForPrivacy, sanitizePageElements } from "../../extension/src/voice/privacy.js";
import { getVoiceStrings } from "../../extension/src/voice/strings.js";

describe("filterTranscriptForPrivacy", () => {
  const strings = getVoiceStrings("en-IN");

  it("allows normal spoken guidance requests", () => {
    const res = filterTranscriptForPrivacy("Where do I apply for a student bus pass in 2026?");
    expect(res).toEqual({
      ok: true,
      transcript: "Where do I apply for a student bus pass in 2026?"
    });
  });

  it("discards 12-digit Aadhaar-like numbers with and without spaces", () => {
    const contiguous = filterTranscriptForPrivacy("My number is 123456789012");
    expect(contiguous.ok).toBe(false);
    if (!contiguous.ok) {
      expect(contiguous.reason).toBe("sensitive_id");
      expect(contiguous.userMessage).toBe(strings.voice.privacyBlockedId);
    }

    const spaced = filterTranscriptForPrivacy("Aadhaar is 1234 5678 9012 please check");
    expect(spaced.ok).toBe(false);
    if (!spaced.ok) expect(spaced.reason).toBe("sensitive_id");
  });

  it("discards long digit strings (OTPs, phone numbers, reference numbers) and PAN", () => {
    expect(filterTranscriptForPrivacy("Enter OTP 482910").ok).toBe(false);
    expect(filterTranscriptForPrivacy("Phone 98765-43210").ok).toBe(false);
    expect(filterTranscriptForPrivacy("PAN ABCDE1234F").ok).toBe(false);
  });

  it("rejects empty transcripts cleanly", () => {
    const res = filterTranscriptForPrivacy("   ");
    expect(res).toEqual({
      ok: false,
      reason: "empty",
      userMessage: strings.voice.emptyTranscript
    });
  });
});

describe("sanitizePageElements", () => {
  it("keeps only element_id, label, field_name, and role while dropping values and textContent", () => {
    const cleaned = sanitizePageElements([
      {
        id: "pw-1",
        label: "Apply for BMTC Bus Pass",
        name: "apply_bmtc",
        role: "link",
        value: "SECRET_VALUE",
        textContent: "Private page document"
      },
      {
        id: "pw-2",
        label: "",
        field_name: "applicant_name"
      },
      {
        id: "pw-3",
        label: ""
      }
    ]);

    expect(cleaned).toEqual([
      {
        element_id: "pw-1",
        label: "Apply for BMTC Bus Pass",
        field_name: "apply_bmtc",
        role: "link"
      },
      {
        element_id: "pw-2",
        label: "applicant_name",
        field_name: "applicant_name"
      }
    ]);
    expect("value" in cleaned[0]).toBe(false);
    expect("textContent" in cleaned[0]).toBe(false);
  });
});
