import { createVoiceConfig, type SupportedVoiceLanguage, type VoiceLanguageConfig } from "./config.js";
import { ensureMicAccessOrReportWorkaround, type MicPermissionCheckResult } from "./mic-permission.js";
import { filterTranscriptForPrivacy, sanitizePageElements, type UntrustedDomCandidate } from "./privacy.js";
import { getVoiceStrings } from "./strings.js";
import type { ModelProvider, STTProvider, TTSProvider, VoiceModelOutput, VoicePageElement, VoiceState } from "./types.js";
import { validateVoiceModelOutput } from "./validator.js";

export interface VoiceControllerSnapshot {
  readonly state: VoiceState;
  readonly lang: SupportedVoiceLanguage;
  readonly suggestion: VoiceModelOutput | null;
  readonly errorMessage: string | null;
  readonly showTypedFallback: boolean;
  readonly needsMicTabWorkaround: boolean;
  readonly micSupported: boolean;
}

export interface VoiceControllerDeps {
  readonly config?: VoiceLanguageConfig;
  readonly stt: STTProvider;
  readonly tts: TTSProvider;
  readonly model: ModelProvider;
  readonly getElements: () => ReadonlyArray<UntrustedDomCandidate | VoicePageElement>;
  readonly checkMicAccess?: () => Promise<MicPermissionCheckResult>;
  readonly handleTranscript?: (transcript: string) => Promise<"handled" | "continue">;
  readonly onAcceptedTranscript?: (transcript: string, output: VoiceModelOutput) => void;
  readonly onChange?: (snapshot: VoiceControllerSnapshot) => void;
}

export class VoiceAssistController {
  private readonly config: VoiceLanguageConfig;
  private readonly stt: STTProvider;
  private readonly tts: TTSProvider;
  private readonly model: ModelProvider;
  private readonly getElements: () => ReadonlyArray<UntrustedDomCandidate | VoicePageElement>;
  private readonly checkMicAccess: () => Promise<MicPermissionCheckResult>;
  private readonly handleTranscript?: (transcript: string) => Promise<"handled" | "continue">;
  private readonly onAcceptedTranscript: (transcript: string, output: VoiceModelOutput) => void;
  private readonly onChange: (snapshot: VoiceControllerSnapshot) => void;

  private snapshot: VoiceControllerSnapshot;
  private activeRunSeq = 0;

  constructor(deps: VoiceControllerDeps) {
    this.config = deps.config ?? createVoiceConfig("en-IN");
    this.stt = deps.stt;
    this.tts = deps.tts;
    this.model = deps.model;
    this.getElements = deps.getElements;
    this.checkMicAccess = deps.checkMicAccess ?? (() => ensureMicAccessOrReportWorkaround());
    this.handleTranscript = deps.handleTranscript;
    this.onAcceptedTranscript = deps.onAcceptedTranscript ?? (() => {});
    this.onChange = deps.onChange ?? (() => {});

    const micSupported = this.stt.isSupported();
    this.snapshot = {
      state: "idle",
      lang: this.config.lang,
      suggestion: null,
      errorMessage: null,
      showTypedFallback: !micSupported,
      needsMicTabWorkaround: false,
      micSupported
    };
  }

  public getSnapshot(): VoiceControllerSnapshot {
    return this.snapshot;
  }

  private setSnapshot(patch: Partial<VoiceControllerSnapshot>): VoiceControllerSnapshot {
    this.snapshot = { ...this.snapshot, ...patch };
    this.onChange(this.snapshot);
    return this.snapshot;
  }

  public async startListening(): Promise<VoiceControllerSnapshot> {
    if (this.snapshot.state === "listening" || this.snapshot.state === "processing") {
      return this.snapshot;
    }

    const strings = getVoiceStrings(this.config.lang);
    if (!this.stt.isSupported()) {
      return this.setSnapshot({
        state: "error",
        errorMessage: strings.voice.micUnavailable,
        showTypedFallback: true,
        needsMicTabWorkaround: false,
        micSupported: false
      });
    }

    this.tts.stop();
    const runSeq = ++this.activeRunSeq;

    const micCheck = await this.checkMicAccess();
    if (runSeq !== this.activeRunSeq) return this.snapshot;
    if (!micCheck.ok) {
      const errorMessage =
        micCheck.reason === "unsupported"
          ? strings.voice.micUnavailable
          : micCheck.needsTabWorkaround
            ? strings.voice.micPromptNeedsTab
            : strings.voice.micDenied;
      return this.setSnapshot({
        state: "error",
        errorMessage,
        showTypedFallback: true,
        needsMicTabWorkaround: micCheck.needsTabWorkaround
      });
    }

    this.setSnapshot({
      state: "listening",
      errorMessage: null,
      needsMicTabWorkaround: false
    });

    try {
      const result = await this.stt.listenOnce({ lang: this.config.lang });
      if (runSeq !== this.activeRunSeq) return this.snapshot;
      return await this.processTranscript(result.transcript, runSeq);
    } catch (err) {
      if (runSeq !== this.activeRunSeq) return this.snapshot;
      const code = typeof (err as { code?: unknown })?.code === "string" ? (err as { code: string }).code : "";
      const denied = code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture";
      return this.setSnapshot({
        state: "error",
        errorMessage: denied ? strings.voice.micPromptNeedsTab : strings.voice.emptyTranscript,
        showTypedFallback: true,
        needsMicTabWorkaround: denied
      });
    }
  }

  public stopListening(): void {
    if (this.snapshot.state !== "listening") return;
    this.stt.stop();
  }

  public async submitTypedFallback(rawText: string): Promise<VoiceControllerSnapshot> {
    this.stt.stop();
    this.tts.stop();
    const runSeq = ++this.activeRunSeq;
    return this.processTranscript(rawText, runSeq);
  }

  public async speakGuidance(text: string): Promise<VoiceControllerSnapshot> {
    const clean = String(text ?? "").trim();
    if (!clean || !this.tts.isSupported()) {
      return this.snapshot;
    }
    if (this.snapshot.state === "listening" || this.snapshot.state === "processing") {
      return this.snapshot;
    }
    const runSeq = ++this.activeRunSeq;
    this.setSnapshot({ state: "speaking", errorMessage: null });
    await this.tts.speak(clean, { lang: this.config.lang });
    if (runSeq !== this.activeRunSeq) return this.snapshot;
    return this.setSnapshot({ state: "idle" });
  }

  public stopSpeaking(): VoiceControllerSnapshot {
    this.activeRunSeq += 1;
    this.tts.stop();
    if (this.snapshot.state === "speaking") {
      return this.setSnapshot({ state: "idle" });
    }
    return this.snapshot;
  }

  public reset(): VoiceControllerSnapshot {
    this.activeRunSeq += 1;
    this.stt.stop();
    this.tts.stop();
    return this.setSnapshot({
      state: "idle",
      suggestion: null,
      errorMessage: null,
      needsMicTabWorkaround: false
    });
  }

  private async processTranscript(rawTranscript: string, runSeq: number): Promise<VoiceControllerSnapshot> {
    const filtered = filterTranscriptForPrivacy(rawTranscript, this.config.lang);
    if (!filtered.ok) {
      return this.setSnapshot({
        state: "error",
        suggestion: null,
        errorMessage: filtered.userMessage
      });
    }

    this.setSnapshot({
      state: "processing",
      errorMessage: null
    });

    if (this.handleTranscript) {
      try {
        const outcome = await this.handleTranscript(filtered.transcript);
        if (runSeq !== this.activeRunSeq) return this.snapshot;
        if (outcome === "handled") {
          return this.setSnapshot({ state: "idle", errorMessage: null });
        }
      } catch (err) {
        if (runSeq !== this.activeRunSeq) return this.snapshot;
        return this.setSnapshot({
          state: "error",
          suggestion: null,
          errorMessage: err instanceof Error ? err.message : "Could not process voice request."
        });
      }
    }

    const sanitizedElements = sanitizePageElements(this.getElements());
    const sentIds = new Set(sanitizedElements.map((el) => el.element_id));

    let rawOutput: VoiceModelOutput;
    try {
      rawOutput = await this.model.suggest({
        lang: this.config.lang,
        transcript: filtered.transcript,
        elements: sanitizedElements
      });
    } catch (err) {
      if (runSeq !== this.activeRunSeq) return this.snapshot;
      return this.setSnapshot({
        state: "error",
        suggestion: null,
        errorMessage: err instanceof Error ? err.message : "Local model failed."
      });
    }

    if (runSeq !== this.activeRunSeq) return this.snapshot;

    const validated = validateVoiceModelOutput(rawOutput, sentIds, this.config.lang);
    if (!validated.ok) {
      return this.setSnapshot({
        state: "error",
        suggestion: null,
        errorMessage: validated.error
      });
    }

    this.setSnapshot({
      state: "speaking",
      suggestion: validated.output,
      errorMessage: null
    });
    this.onAcceptedTranscript(filtered.transcript, validated.output);

    if (this.tts.isSupported()) {
      await this.tts.speak(validated.output.instruction_text, { lang: this.config.lang });
    }

    if (runSeq !== this.activeRunSeq) return this.snapshot;

    return this.setSnapshot({ state: "idle" });
  }
}
