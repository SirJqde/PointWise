import { describe, expect, it, vi } from "vitest";
import { createVoiceConfig } from "../../extension/src/voice/config.js";
import { VOICE_EVAL_ELEMENTS } from "../../extension/src/voice/eval-data.js";
import { VoiceAssistController } from "../../extension/src/voice/state-machine.js";
import { getVoiceStrings } from "../../extension/src/voice/strings.js";
import { StubVoiceModelProvider } from "../../extension/src/voice/stub-model.js";
import type { STTProvider, TTSProvider } from "../../extension/src/voice/types.js";

function createFakeStt(overrides: Partial<STTProvider> = {}): STTProvider {
  return {
    id: "fake-stt",
    isSupported: () => true,
    listenOnce: async () => ({ transcript: "Apply for a student bus pass", confidence: 0.95 }),
    stop: vi.fn(),
    ...overrides
  };
}

function createFakeTts(overrides: Partial<TTSProvider> = {}): TTSProvider {
  return {
    id: "fake-tts",
    isSupported: () => true,
    speak: vi.fn(async () => {}),
    stop: vi.fn(),
    ...overrides
  };
}

describe("VoiceAssistController state machine", () => {
  const strings = getVoiceStrings("en-IN");

  it("transitions idle -> listening -> processing -> speaking -> idle on a valid request", async () => {
    const states: string[] = [];
    const tts = createFakeTts();
    const controller = new VoiceAssistController({
      config: createVoiceConfig("en-IN"),
      stt: createFakeStt(),
      tts,
      model: new StubVoiceModelProvider(),
      getElements: () => VOICE_EVAL_ELEMENTS,
      checkMicAccess: async () => ({ ok: true }),
      onChange: (snap) => states.push(snap.state)
    });

    const finalSnap = await controller.startListening();

    expect(states).toEqual(["listening", "processing", "speaking", "idle"]);
    expect(finalSnap.state).toBe("idle");
    expect(finalSnap.suggestion?.element_id).toBe("pw-eval-bus-pass");
    expect(tts.speak).toHaveBeenCalledOnce();
  });

  it("discards transcripts containing 12-digit Aadhaar numbers before calling the model", async () => {
    const modelSpy = vi.fn(async () => ({
      element_id: null,
      instruction_text: "No",
      on_screen_label: "",
      confidence: 0
    }));

    const controller = new VoiceAssistController({
      stt: createFakeStt({
        listenOnce: async () => ({ transcript: "My Aadhaar is 1234 5678 9012" })
      }),
      tts: createFakeTts(),
      model: { id: "spy", suggest: modelSpy },
      getElements: () => VOICE_EVAL_ELEMENTS,
      checkMicAccess: async () => ({ ok: true })
    });

    const snap = await controller.startListening();

    expect(modelSpy).not.toHaveBeenCalled();
    expect(snap.state).toBe("error");
    expect(snap.suggestion).toBeNull();
    expect(snap.errorMessage).toBe(strings.voice.privacyBlockedId);
  });

  it("enables typed fallback and mic tab workaround when side panel cannot show mic prompt", async () => {
    const controller = new VoiceAssistController({
      stt: createFakeStt(),
      tts: createFakeTts(),
      model: new StubVoiceModelProvider(),
      getElements: () => VOICE_EVAL_ELEMENTS,
      checkMicAccess: async () => ({
        ok: false,
        reason: "prompt_blocked",
        needsTabWorkaround: true
      })
    });

    const blockedSnap = await controller.startListening();
    expect(blockedSnap.state).toBe("error");
    expect(blockedSnap.showTypedFallback).toBe(true);
    expect(blockedSnap.needsMicTabWorkaround).toBe(true);

    const typedSnap = await controller.submitTypedFallback("Check my application status");
    expect(typedSnap.state).toBe("idle");
    expect(typedSnap.suggestion?.element_id).toBe("pw-eval-status");
  });

  it("rejects unknown element_id returned by a misbehaving model", async () => {
    const controller = new VoiceAssistController({
      stt: createFakeStt(),
      tts: createFakeTts(),
      model: {
        id: "bad-model",
        suggest: async () => ({
          element_id: "pw-invented-id",
          instruction_text: "Click invented button",
          on_screen_label: "Invented",
          confidence: 0.99
        })
      },
      getElements: () => [{ element_id: "pw-real-1", label: "Home" }],
      checkMicAccess: async () => ({ ok: true })
    });

    const snap = await controller.startListening();
    expect(snap.state).toBe("error");
    expect(snap.suggestion).toBeNull();
    expect(snap.errorMessage).toMatch(/unknown element_id/i);
  });

  it("routes clean transcripts to handleTranscript while blocking sensitive IDs beforehand", async () => {
    const handled: string[] = [];
    const modelSpy = vi.fn();
    const controller = new VoiceAssistController({
      stt: createFakeStt({
        listenOnce: async () => ({ transcript: "Apply for a student bus pass" })
      }),
      tts: createFakeTts(),
      model: { id: "spy", suggest: modelSpy },
      getElements: () => [],
      checkMicAccess: async () => ({ ok: true }),
      handleTranscript: async (text) => {
        handled.push(text);
        return "handled";
      }
    });

    const okSnap = await controller.startListening();
    expect(okSnap.state).toBe("idle");
    expect(handled).toEqual(["Apply for a student bus pass"]);
    expect(modelSpy).not.toHaveBeenCalled();

    const blockedSnap = await controller.submitTypedFallback("OTP 482 910");
    expect(blockedSnap.state).toBe("error");
    expect(handled).toHaveLength(1);
  });

  it("speaks step-by-step guidance via speakGuidance", async () => {
    const tts = createFakeTts();
    const states: string[] = [];
    const controller = new VoiceAssistController({
      stt: createFakeStt(),
      tts,
      model: new StubVoiceModelProvider(),
      getElements: () => [],
      onChange: (snap) => states.push(snap.state)
    });

    const snap = await controller.speakGuidance("Step 1 of 2. Click Apply for BMTC Bus Pass.");
    expect(states).toEqual(["speaking", "idle"]);
    expect(snap.state).toBe("idle");
    expect(tts.speak).toHaveBeenCalledWith("Step 1 of 2. Click Apply for BMTC Bus Pass.", { lang: "en-IN" });
  });
});
