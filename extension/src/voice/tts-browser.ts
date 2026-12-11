import type { TTSOptions, TTSProvider } from "./types.js";

interface SynthesisLike {
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
}

/**
 * Local browser speech output using window.speechSynthesis.
 */
export class BrowserTTSProvider implements TTSProvider {
  public readonly id = "browser-speech-synthesis";
  private readonly host: {
    speechSynthesis?: SynthesisLike;
    SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
  };
  private settleCurrent: (() => void) | null = null;

  constructor(
    host: {
      speechSynthesis?: SynthesisLike;
      SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
    } = globalThis as unknown as {
      speechSynthesis?: SynthesisLike;
      SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
    }
  ) {
    this.host = host;
  }

  public isSupported(): boolean {
    return (
      typeof this.host.speechSynthesis?.speak === "function" &&
      typeof this.host.SpeechSynthesisUtterance === "function"
    );
  }

  public speak(text: string, options: TTSOptions): Promise<void> {
    const clean = String(text ?? "").trim();
    if (!clean || !this.isSupported()) {
      return Promise.resolve();
    }

    this.stop();

    const synthesis = this.host.speechSynthesis!;
    const UtteranceCtor = this.host.SpeechSynthesisUtterance!;

    return new Promise<void>((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        if (this.settleCurrent === done) this.settleCurrent = null;
        resolve();
      };

      this.settleCurrent = done;
      const utterance = new UtteranceCtor(clean);
      utterance.lang = options.lang;
      utterance.onend = done;
      utterance.onerror = done;

      try {
        synthesis.speak(utterance);
      } catch {
        done();
      }
    });
  }

  public stop(): void {
    try {
      this.host.speechSynthesis?.cancel();
    } catch {
      // Ignore synthesis cancel failures when no speech is active.
    }
    this.settleCurrent?.();
  }
}
