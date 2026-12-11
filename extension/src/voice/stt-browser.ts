import type { STTOptions, STTProvider, STTResult } from "./types.js";

interface SpeechRecognitionAlternativeLike {
  readonly transcript?: string;
  readonly confidence?: number;
}

interface SpeechRecognitionResultLike {
  readonly 0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  readonly results?: {
    readonly 0?: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  readonly error?: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

export class STTError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "STTError";
    this.code = code;
  }
}

function getSpeechRecognitionCtor(win: Record<string, unknown> = globalThis as Record<string, unknown>): SpeechRecognitionCtor | null {
  const ctor = win.webkitSpeechRecognition ?? win.SpeechRecognition;
  return typeof ctor === "function" ? (ctor as SpeechRecognitionCtor) : null;
}

/**
 * Push-to-talk browser speech input using webkitSpeechRecognition.
 * Configured strictly with interimResults=false, continuous=false, and lang="en-IN".
 */
export class BrowserSTTProvider implements STTProvider {
  public readonly id = "browser-webkit-stt";
  private activeRecognition: SpeechRecognitionInstance | null = null;
  private readonly host: Record<string, unknown>;

  constructor(host: Record<string, unknown> = globalThis as Record<string, unknown>) {
    this.host = host;
  }

  public isSupported(): boolean {
    return getSpeechRecognitionCtor(this.host) !== null;
  }

  public listenOnce(options: STTOptions): Promise<STTResult> {
    const Ctor = getSpeechRecognitionCtor(this.host);
    if (!Ctor) {
      return Promise.reject(new STTError("unsupported", "Speech recognition is not supported."));
    }

    this.stop();

    return new Promise<STTResult>((resolve, reject) => {
      const recognition = new Ctor();
      this.activeRecognition = recognition;
      let settled = false;

      recognition.lang = options.lang;
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;

      const finishResolve = (result: STTResult): void => {
        if (settled) return;
        settled = true;
        if (this.activeRecognition === recognition) this.activeRecognition = null;
        resolve(result);
      };

      const finishReject = (code: string, message: string): void => {
        if (settled) return;
        settled = true;
        if (this.activeRecognition === recognition) this.activeRecognition = null;
        reject(new STTError(code, message));
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        const alt = event.results?.[0]?.[0];
        const transcript = String(alt?.transcript ?? "").trim();
        const confidence = typeof alt?.confidence === "number" ? alt.confidence : undefined;
        finishResolve({ transcript, confidence });
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        const code = event.error || "stt-error";
        finishReject(code, `Speech recognition error: ${code}`);
      };

      recognition.onend = () => {
        if (!settled) {
          finishResolve({ transcript: "" });
        }
      };

      try {
        recognition.start();
      } catch (err) {
        finishReject("start-failed", err instanceof Error ? err.message : "Could not start speech recognition.");
      }
    });
  }

  public stop(): void {
    if (!this.activeRecognition) return;
    const rec = this.activeRecognition;
    this.activeRecognition = null;
    try {
      rec.stop();
    } catch {
      try {
        rec.abort();
      } catch {
        // Ignore already-stopped recognition instances.
      }
    }
  }
}
