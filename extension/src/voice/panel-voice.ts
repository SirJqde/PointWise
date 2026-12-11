import { createVoiceConfig } from "./config.js";
import { VOICE_EVAL_ELEMENTS } from "./eval-data.js";
import { VoiceEvalRunner } from "./eval-runner.js";
import { openMicPermissionTab } from "./mic-permission.js";
import { VoiceAssistController, type VoiceControllerSnapshot } from "./state-machine.js";
import { getVoiceStrings } from "./strings.js";
import { BrowserSTTProvider } from "./stt-browser.js";
import { StubVoiceModelProvider } from "./stub-model.js";
import { BrowserTTSProvider } from "./tts-browser.js";
import type { UntrustedDomCandidate } from "./privacy.js";

export interface UiSnapshotLike {
  enabled?: boolean;
  currentGuide?: { targetId?: string | null; targetLabel?: string; instruction?: string } | null;
  candidateSites?: Array<{ id?: string; name?: string; domain?: string }>;
  plan?: { steps?: Array<{ stepNumber?: number; title?: string }> } | null;
}

export interface MountedVoicePanel {
  syncEnabled(enabled: boolean): void;
  getController(): VoiceAssistController;
}

function collectSafeUiElements(snap: UiSnapshotLike | null): UntrustedDomCandidate[] {
  const candidates: UntrustedDomCandidate[] = [];
  if (snap?.currentGuide?.targetId && snap.currentGuide.targetLabel) {
    candidates.push({
      id: snap.currentGuide.targetId,
      label: snap.currentGuide.targetLabel,
      role: "target"
    });
  }
  for (const site of snap?.candidateSites ?? []) {
    if (site?.id && site?.name) {
      candidates.push({ id: site.id, label: site.name, role: "site" });
    }
  }
  return candidates;
}

export function mountVoicePanel(options: {
  doc: Document;
  win: Window;
  getSnapshot: () => UiSnapshotLike | null;
}): MountedVoicePanel {
  const { doc, win, getSnapshot } = options;
  const root = doc.getElementById("pw-voice-panel");
  const config = createVoiceConfig("en-IN");
  const strings = getVoiceStrings(config.lang);

  const stt = new BrowserSTTProvider(win as unknown as Record<string, unknown>);
  const tts = new BrowserTTSProvider(win as unknown as { speechSynthesis?: SpeechSynthesis; SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance });
  const model = new StubVoiceModelProvider();

  const titleEl = doc.getElementById("pw-voice-title");
  const stateBadge = doc.getElementById("pw-voice-state");
  const pttBtn = doc.getElementById("pw-voice-ptt-btn") as HTMLButtonElement | null;
  const stopAudioBtn = doc.getElementById("pw-voice-stop-audio-btn") as HTMLButtonElement | null;
  const statusNote = doc.getElementById("pw-voice-status");
  const micActions = doc.getElementById("pw-voice-mic-actions");
  const micTabBtn = doc.getElementById("pw-voice-mic-tab-btn") as HTMLButtonElement | null;
  const retryBtn = doc.getElementById("pw-voice-retry-btn") as HTMLButtonElement | null;
  const fallbackForm = doc.getElementById("pw-voice-fallback-form") as HTMLFormElement | null;
  const fallbackLabel = doc.getElementById("pw-voice-fallback-label");
  const fallbackInput = doc.getElementById("pw-voice-fallback-input") as HTMLInputElement | null;
  const fallbackSubmit = doc.getElementById("pw-voice-fallback-submit") as HTMLButtonElement | null;
  const resultBox = doc.getElementById("pw-voice-result");
  const resultHeading = doc.getElementById("pw-voice-result-heading");
  const resultLabel = doc.getElementById("pw-voice-result-label");
  const resultInstruction = doc.getElementById("pw-voice-result-instruction");
  const resultMeta = doc.getElementById("pw-voice-result-meta");

  const evalToggleBtn = doc.getElementById("pw-voice-eval-toggle") as HTMLButtonElement | null;
  const evalPanel = doc.getElementById("pw-voice-eval");
  const evalTitle = doc.getElementById("pw-voice-eval-title");
  const evalNote = doc.getElementById("pw-voice-eval-note");
  const evalProgress = doc.getElementById("pw-voice-eval-progress");
  const evalPrompt = doc.getElementById("pw-voice-eval-prompt");
  const evalHint = doc.getElementById("pw-voice-eval-hint");
  const evalForm = doc.getElementById("pw-voice-eval-form") as HTMLFormElement | null;
  const evalInput = doc.getElementById("pw-voice-eval-input") as HTMLInputElement | null;
  const evalRunBtn = doc.getElementById("pw-voice-eval-run") as HTMLButtonElement | null;
  const evalSkipBtn = doc.getElementById("pw-voice-eval-skip") as HTMLButtonElement | null;
  const evalRestartBtn = doc.getElementById("pw-voice-eval-restart") as HTMLButtonElement | null;
  const evalResults = doc.getElementById("pw-voice-eval-results");

  if (titleEl) titleEl.textContent = strings.voice.sectionTitle;
  if (micTabBtn) micTabBtn.textContent = strings.voice.openMicTabButton;
  if (retryBtn) retryBtn.textContent = strings.voice.retryVoiceButton;
  if (fallbackLabel) fallbackLabel.textContent = strings.voice.fallbackLabel;
  if (fallbackInput) fallbackInput.placeholder = strings.voice.fallbackPlaceholder;
  if (fallbackSubmit) fallbackSubmit.textContent = strings.voice.fallbackSubmit;
  if (stopAudioBtn) stopAudioBtn.textContent = strings.voice.stopSpeaking;
  if (resultHeading) resultHeading.textContent = strings.voice.suggestionHeading;
  if (evalToggleBtn) evalToggleBtn.textContent = strings.eval.toggleLabel;
  if (evalTitle) evalTitle.textContent = strings.eval.title;
  if (evalNote) evalNote.textContent = strings.eval.memoryOnlyNote;
  if (evalHint) evalHint.textContent = strings.eval.speakPhraseHint;
  if (evalInput) evalInput.placeholder = strings.eval.typedCheckPlaceholder;
  if (evalRunBtn) evalRunBtn.textContent = strings.eval.runPhraseButton;
  if (evalSkipBtn) evalSkipBtn.textContent = strings.eval.skipButton;
  if (evalRestartBtn) evalRestartBtn.textContent = strings.eval.restartButton;

  let panelEnabled = true;
  let evalOpen = false;
  const evalRunner = new VoiceEvalRunner(model, undefined, config.lang);

  const renderEval = (): void => {
    if (!evalPanel || !evalProgress || !evalPrompt || !evalResults) return;
    evalPanel.classList.toggle("hidden", !evalOpen);
    evalToggleBtn?.setAttribute("aria-expanded", String(evalOpen));
    if (!evalOpen) return;

    const current = evalRunner.getCurrentCase();
    const summary = evalRunner.getSummary();

    if (current) {
      evalProgress.textContent = `${strings.eval.progressLabel} ${evalRunner.getCurrentIndex() + 1} of ${summary.total} · ${summary.passedCount} passed`;
      evalPrompt.textContent = `${strings.eval.expectedLabel}: "${current.phrase}"`;
    } else {
      evalProgress.textContent = `${strings.eval.summaryHeading}: ${summary.passedCount} / ${summary.total} passed`;
      evalPrompt.textContent = "";
    }

    evalForm?.classList.toggle("hidden", !current);
    evalSkipBtn?.classList.toggle("hidden", !current);

    evalResults.replaceChildren();
    const visibleRecords = summary.isFinished ? summary.results : summary.results.slice(-3);
    for (const rec of visibleRecords) {
      const li = doc.createElement("li");
      li.className = rec.passed ? "pw-eval-pass" : "pw-eval-fail";
      const badge = rec.passed ? "PASS" : "FAIL";
      li.textContent = `[${badge}] ${strings.eval.expectedLabel}: "${rec.expectedPhrase}" | ${strings.eval.heardLabel}: "${rec.heard}"`;
      evalResults.appendChild(li);
    }
  };

  const renderVoice = (snap: VoiceControllerSnapshot): void => {
    if (!root) return;
    root.dataset.voiceState = snap.state;
    if (stateBadge) stateBadge.textContent = strings.voice.states[snap.state];

    if (pttBtn) {
      pttBtn.disabled = !panelEnabled || snap.state === "processing" || !snap.micSupported;
      pttBtn.textContent =
        snap.state === "listening" ? strings.voice.listeningPrompt : strings.voice.holdOrTapToSpeak;
      pttBtn.setAttribute("aria-pressed", String(snap.state === "listening"));
    }

    stopAudioBtn?.classList.toggle("hidden", snap.state !== "speaking");

    if (statusNote) {
      let msg = "";
      if (snap.state === "listening") msg = strings.voice.listeningPrompt;
      else if (snap.state === "processing") msg = strings.voice.processingPrompt;
      else if (snap.state === "speaking") msg = strings.voice.speakingPrompt;
      else if (snap.errorMessage) msg = snap.errorMessage;
      statusNote.textContent = msg;
      statusNote.classList.toggle("hidden", !msg);
      statusNote.classList.toggle("pw-voice-error", Boolean(snap.errorMessage && snap.state === "error"));
    }

    micActions?.classList.toggle("hidden", !snap.needsMicTabWorkaround);

    if (fallbackForm) {
      fallbackForm.classList.toggle("hidden", !snap.showTypedFallback && snap.state !== "error");
    }
    if (fallbackInput) fallbackInput.disabled = !panelEnabled || snap.state === "processing";
    if (fallbackSubmit) fallbackSubmit.disabled = !panelEnabled || snap.state === "processing";

    if (resultBox && resultLabel && resultInstruction && resultMeta) {
      if (snap.suggestion) {
        resultBox.classList.remove("hidden");
        resultLabel.textContent = snap.suggestion.on_screen_label || strings.voice.noMatchMessage;
        resultInstruction.textContent = snap.suggestion.instruction_text;
        const pct = Math.round(snap.suggestion.confidence * 100);
        resultMeta.textContent = `${strings.voice.confidenceLabel}: ${pct}% · ${strings.voice.advisoryNote}`;
      } else {
        resultBox.classList.add("hidden");
      }
    }
  };

  const controller = new VoiceAssistController({
    config,
    stt,
    tts,
    model,
    getElements: () => (evalOpen ? [...VOICE_EVAL_ELEMENTS] : collectSafeUiElements(getSnapshot())),
    onAcceptedTranscript: (transcript, output) => {
      if (!evalOpen || !evalRunner.getCurrentCase()) return;
      void evalRunner.recordHeard(transcript, output).then(() => renderEval());
    },
    onChange: renderVoice
  });

  let pressStartedAt = 0;

  pttBtn?.addEventListener("pointerdown", () => {
    if (pttBtn.disabled) return;
    const current = controller.getSnapshot();
    if (current.state === "listening") {
      pressStartedAt = 0;
      controller.stopListening();
      return;
    }
    pressStartedAt = Date.now();
    void controller.startListening();
  });

  pttBtn?.addEventListener("pointerup", () => {
    if (!pressStartedAt) return;
    const heldMs = Date.now() - pressStartedAt;
    pressStartedAt = 0;
    if (heldMs >= 350 && controller.getSnapshot().state === "listening") {
      controller.stopListening();
    }
  });

  pttBtn?.addEventListener("pointercancel", () => {
    pressStartedAt = 0;
    if (controller.getSnapshot().state === "listening") {
      controller.stopListening();
    }
  });

  pttBtn?.addEventListener("click", (event) => {
    // Support keyboard activation (Enter/Space produces detail === 0).
    if (event.detail !== 0 || pttBtn.disabled) return;
    if (controller.getSnapshot().state === "listening") {
      controller.stopListening();
    } else {
      void controller.startListening();
    }
  });

  stopAudioBtn?.addEventListener("click", () => {
    controller.stopSpeaking();
  });

  micTabBtn?.addEventListener("click", () => {
    void openMicPermissionTab(undefined, win);
  });

  retryBtn?.addEventListener("click", () => {
    void controller.startListening();
  });

  fallbackForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!fallbackInput) return;
    const text = fallbackInput.value;
    fallbackInput.value = "";
    void controller.submitTypedFallback(text);
  });

  evalToggleBtn?.addEventListener("click", () => {
    evalOpen = !evalOpen;
    renderEval();
  });

  evalForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!evalInput) return;
    const text = evalInput.value;
    evalInput.value = "";
    await evalRunner.recordHeard(text);
    renderEval();
  });

  evalSkipBtn?.addEventListener("click", () => {
    evalRunner.skipCurrent();
    renderEval();
  });

  evalRestartBtn?.addEventListener("click", () => {
    evalRunner.restart();
    renderEval();
  });

  doc.addEventListener("visibilitychange", () => {
    if (doc.hidden) {
      controller.stopListening();
      controller.stopSpeaking();
    }
  });

  renderVoice(controller.getSnapshot());
  renderEval();

  return {
    syncEnabled(enabled: boolean): void {
      panelEnabled = enabled;
      if (!enabled) {
        controller.reset();
      } else {
        renderVoice(controller.getSnapshot());
      }
    },
    getController(): VoiceAssistController {
      return controller;
    }
  };
}
