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
    expect(filterTranscriptForPrivacy("Apply for Form 16 download").ok).toBe(true);
    expect(filterTranscriptForPrivacy("Form 16 2026 download").ok).toBe(true);
    expect(filterTranscriptForPrivacy("Step 1 of 10").ok).toBe(true);
  });

  it("discards 12-digit Aadhaar-like numbers with spaces, hyphens, dots, or slashes", () => {
    const contiguous = filterTranscriptForPrivacy("My number is 123456789012");
    expect(contiguous.ok).toBe(false);
    if (!contiguous.ok) {
      expect(contiguous.reason).toBe("sensitive_id");
      expect(contiguous.userMessage).toBe(strings.voice.privacyBlockedId);
    }

    expect(filterTranscriptForPrivacy("Aadhaar is 1234 5678 9012 please check").ok).toBe(false);
    expect(filterTranscriptForPrivacy("Aadhaar 1234-5678-9012").ok).toBe(false);
    expect(filterTranscriptForPrivacy("Aadhaar 1234.5678.9012").ok).toBe(false);
    expect(filterTranscriptForPrivacy("Aadhaar 1234/5678/9012").ok).toBe(false);
  });

  it("discards long digit strings, spaced OTPs, spoken digit words, and PAN", () => {
    expect(filterTranscriptForPrivacy("Enter OTP 482910").ok).toBe(false);
    expect(filterTranscriptForPrivacy("Enter OTP 482 910").ok).toBe(false);
    expect(filterTranscriptForPrivacy("Phone 98765-43210").ok).toBe(false);
    expect(filterTranscriptForPrivacy("PAN ABCDE1234F").ok).toBe(false);
    expect(
      filterTranscriptForPrivacy("My number is one two three four five six seven eight nine zero one two").ok
    ).toBe(false);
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
