import type { SupportedVoiceLanguage } from "./config.js";

export type VoiceState = "idle" | "listening" | "processing" | "speaking" | "error";

/**
 * Minimal page element metadata forwarded to the voice model.
 * Strictly limited to identifiers, labels, and field names — never values or page body text.
 */
export interface VoicePageElement {
  readonly element_id: string;
  readonly label: string;
  readonly field_name?: string;
  readonly role?: string;
}

export interface VoiceModelInput {
  readonly lang: SupportedVoiceLanguage;
  readonly transcript: string;
  readonly elements: readonly VoicePageElement[];
}

/**
 * Advisory-only model output contract.
 * Nothing returned here may execute or trigger an action on the page.
 */
export interface VoiceModelOutput {
  readonly element_id: string | null;
  readonly instruction_text: string;
  readonly on_screen_label: string;
  readonly confidence: number;
}

export interface STTResult {
  readonly transcript: string;
  readonly confidence?: number;
}

export interface STTOptions {
  readonly lang: SupportedVoiceLanguage;
}

export interface STTProvider {
  readonly id: string;
  isSupported(): boolean;
  listenOnce(options: STTOptions): Promise<STTResult>;
  stop(): void;
}

export interface TTSOptions {
  readonly lang: SupportedVoiceLanguage;
}

export interface TTSProvider {
  readonly id: string;
  isSupported(): boolean;
  speak(text: string, options: TTSOptions): Promise<void>;
  stop(): void;
}

export interface ModelProvider {
  readonly id: string;
  suggest(input: VoiceModelInput): Promise<VoiceModelOutput>;
}
