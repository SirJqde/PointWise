import { createVoiceConfig } from "./config.js";
import { VOICE_EVAL_ELEMENTS } from "./eval-data.js";
import { VoiceEvalRunner } from "./eval-runner.js";
import { openMicPermissionTab } from "./mic-permission.js";
import { VoiceAssistController } from "./state-machine.js";
import { getVoiceStrings } from "./strings.js";
import { BrowserSTTProvider } from "./stt-browser.js";
import { StubVoiceModelProvider } from "./stub-model.js";
import { BrowserTTSProvider } from "./tts-browser.js";
function collectSafeUiElements(snap) {
    const candidates = [];
    for (const el of snap?.pageElements ?? []) {
        if (el?.id && el?.label) {
            candidates.push({ id: el.id, label: el.label, role: el.role || "control" });
        }
    }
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
function buildSpokenGuidanceForSnapshot(snap) {
    if (!snap?.enabled || snap.busy)
        return null;
    switch (snap.status) {
        case "clarifying": {
            const prompt = snap.clarifyingQuestions?.[0]?.prompt?.trim();
            if (!prompt)
                return null;
            return { key: `clarifying:${prompt}`, text: prompt };
        }
        case "selecting_site": {
            const count = snap.candidateSites?.length ?? 0;
            if (!count)
                return { key: "selecting_site:0", text: "No matching official websites were found." };
            const firstName = snap.candidateSites?.[0]?.name || "the top portal";
            return {
                key: `selecting_site:${count}:${firstName}`,
                text: `Found ${count} official ${count === 1 ? "website" : "websites"}. Select ${firstName} or choose another from the list.`
            };
        }
        case "confirming_plan": {
            const title = snap.plan?.title || "your plan";
            const steps = snap.plan?.steps?.length ?? 0;
            return {
                key: `confirming_plan:${title}:${steps}`,
                text: `Plan ready for ${title} with ${steps} ${steps === 1 ? "step" : "steps"}. Review and click Confirm and start, or say confirm.`
            };
        }
        case "guiding": {
            const instruction = snap.currentGuide?.instruction?.trim();
            if (!instruction)
                return null;
            const total = snap.plan?.steps?.length ?? 0;
            const stepNum = Math.min((snap.currentStepIndex ?? 0) + 1, Math.max(total, 1));
            const prefix = total ? `Step ${stepNum} of ${total}. ` : "";
            const sensitivity = snap.currentGuide?.sensitivity;
            const privacySuffix = sensitivity && sensitivity !== "normal"
                ? ` Complete this ${sensitivity} step yourself on the website.`
                : "";
            return {
                key: `guiding:${stepNum}:${instruction}:${sensitivity ?? "normal"}`,
                text: `${prefix}${instruction}${privacySuffix}`
            };
        }
        case "off_track_on_site": {
            const reason = snap.recovery?.offTrackReason || "You moved off the planned path.";
            const instruction = snap.currentGuide?.instruction || "";
            return {
                key: `off_track:${reason}:${instruction}`,
                text: `${reason} ${instruction}`.trim()
            };
        }
        case "away_from_site":
            return {
                key: "away_from_site",
                text: "Task paused. Click Return to Official Page to continue."
            };
        case "completed":
            return {
                key: `completed:${snap.plan?.title || ""}`,
                text: "Task complete."
            };
        default:
            return null;
    }
}
export function mountVoicePanel(options) {
    const { doc, win, getSnapshot } = options;
    const root = doc.getElementById("pw-voice-panel");
    const config = createVoiceConfig("en-IN");
    const strings = getVoiceStrings(config.lang);
    const stt = new BrowserSTTProvider(win);
    const tts = new BrowserTTSProvider(win);
    const model = new StubVoiceModelProvider();
    const titleEl = doc.getElementById("pw-voice-title");
    const stateBadge = doc.getElementById("pw-voice-state");
    const pttBtn = doc.getElementById("pw-voice-ptt-btn");
    const stopAudioBtn = doc.getElementById("pw-voice-stop-audio-btn");
    const statusNote = doc.getElementById("pw-voice-status");
    const micActions = doc.getElementById("pw-voice-mic-actions");
    const micTabBtn = doc.getElementById("pw-voice-mic-tab-btn");
    const retryBtn = doc.getElementById("pw-voice-retry-btn");
    const fallbackForm = doc.getElementById("pw-voice-fallback-form");
    const fallbackLabel = doc.getElementById("pw-voice-fallback-label");
    const fallbackInput = doc.getElementById("pw-voice-fallback-input");
    const fallbackSubmit = doc.getElementById("pw-voice-fallback-submit");
    const resultBox = doc.getElementById("pw-voice-result");
    const resultHeading = doc.getElementById("pw-voice-result-heading");
    const resultLabel = doc.getElementById("pw-voice-result-label");
    const resultInstruction = doc.getElementById("pw-voice-result-instruction");
    const resultMeta = doc.getElementById("pw-voice-result-meta");
    const evalToggleBtn = doc.getElementById("pw-voice-eval-toggle");
    const evalPanel = doc.getElementById("pw-voice-eval");
    const evalTitle = doc.getElementById("pw-voice-eval-title");
    const evalNote = doc.getElementById("pw-voice-eval-note");
    const evalProgress = doc.getElementById("pw-voice-eval-progress");
    const evalPrompt = doc.getElementById("pw-voice-eval-prompt");
    const evalHint = doc.getElementById("pw-voice-eval-hint");
    const evalForm = doc.getElementById("pw-voice-eval-form");
    const evalInput = doc.getElementById("pw-voice-eval-input");
    const evalRunBtn = doc.getElementById("pw-voice-eval-run");
    const evalSkipBtn = doc.getElementById("pw-voice-eval-skip");
    const evalRestartBtn = doc.getElementById("pw-voice-eval-restart");
    const evalResults = doc.getElementById("pw-voice-eval-results");
    if (titleEl)
        titleEl.textContent = strings.voice.sectionTitle;
    if (micTabBtn)
        micTabBtn.textContent = strings.voice.openMicTabButton;
    if (retryBtn)
        retryBtn.textContent = strings.voice.retryVoiceButton;
    if (fallbackLabel)
        fallbackLabel.textContent = strings.voice.fallbackLabel;
    if (fallbackInput)
        fallbackInput.placeholder = strings.voice.fallbackPlaceholder;
    if (fallbackSubmit)
        fallbackSubmit.textContent = strings.voice.fallbackSubmit;
    if (stopAudioBtn)
        stopAudioBtn.textContent = strings.voice.stopSpeaking;
    if (resultHeading)
        resultHeading.textContent = strings.voice.suggestionHeading;
    if (evalToggleBtn)
        evalToggleBtn.textContent = strings.eval.toggleLabel;
    if (evalTitle)
        evalTitle.textContent = strings.eval.title;
    if (evalNote)
        evalNote.textContent = strings.eval.memoryOnlyNote;
    if (evalHint)
        evalHint.textContent = strings.eval.speakPhraseHint;
    if (evalInput)
        evalInput.placeholder = strings.eval.typedCheckPlaceholder;
    if (evalRunBtn)
        evalRunBtn.textContent = strings.eval.runPhraseButton;
    if (evalSkipBtn)
        evalSkipBtn.textContent = strings.eval.skipButton;
    if (evalRestartBtn)
        evalRestartBtn.textContent = strings.eval.restartButton;
    let panelEnabled = true;
    let evalOpen = false;
    let spokenGuidanceEnabled = false;
    let lastSpokenKey = "";
    const evalRunner = new VoiceEvalRunner(model, undefined, config.lang);
    const renderEval = () => {
        if (!evalPanel || !evalProgress || !evalPrompt || !evalResults)
            return;
        evalPanel.classList.toggle("hidden", !evalOpen);
        evalToggleBtn?.setAttribute("aria-expanded", String(evalOpen));
        if (!evalOpen)
            return;
        const current = evalRunner.getCurrentCase();
        const summary = evalRunner.getSummary();
        if (current) {
            evalProgress.textContent = `${strings.eval.progressLabel} ${evalRunner.getCurrentIndex() + 1} of ${summary.total} · ${summary.passedCount} passed`;
            evalPrompt.textContent = `${strings.eval.expectedLabel}: "${current.phrase}"`;
        }
        else {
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
    const renderVoice = (snap) => {
        if (!root)
            return;
        root.dataset.voiceState = snap.state;
        if (stateBadge)
            stateBadge.textContent = strings.voice.states[snap.state];
        if (pttBtn) {
            pttBtn.disabled = !panelEnabled || snap.state === "processing" || !snap.micSupported;
            pttBtn.textContent =
                snap.state === "listening" ? strings.voice.listeningPrompt : strings.voice.holdOrTapToSpeak;
            pttBtn.setAttribute("aria-pressed", String(snap.state === "listening"));
        }
        stopAudioBtn?.classList.toggle("hidden", snap.state !== "speaking");
        if (statusNote) {
            let msg = "";
            if (snap.state === "listening")
                msg = strings.voice.listeningPrompt;
            else if (snap.state === "processing")
                msg = strings.voice.processingPrompt;
            else if (snap.state === "speaking")
                msg = strings.voice.speakingPrompt;
            else if (snap.errorMessage)
                msg = snap.errorMessage;
            statusNote.textContent = msg;
            statusNote.classList.toggle("hidden", !msg);
            statusNote.classList.toggle("pw-voice-error", Boolean(snap.errorMessage && snap.state === "error"));
        }
        micActions?.classList.toggle("hidden", !snap.needsMicTabWorkaround);
        if (fallbackForm) {
            fallbackForm.classList.toggle("hidden", !snap.showTypedFallback && snap.state !== "error");
        }
        if (fallbackInput)
            fallbackInput.disabled = !panelEnabled || snap.state === "processing";
        if (fallbackSubmit)
            fallbackSubmit.disabled = !panelEnabled || snap.state === "processing";
        if (resultBox && resultLabel && resultInstruction && resultMeta) {
            if (snap.suggestion) {
                resultBox.classList.remove("hidden");
                resultLabel.textContent = snap.suggestion.on_screen_label || strings.voice.noMatchMessage;
                resultInstruction.textContent = snap.suggestion.instruction_text;
                const pct = Math.round(snap.suggestion.confidence * 100);
                resultMeta.textContent = `${strings.voice.confidenceLabel}: ${pct}% · ${strings.voice.advisoryNote}`;
            }
            else {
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
        handleTranscript: async (transcript) => {
            if (evalOpen)
                return "continue";
            spokenGuidanceEnabled = true;
            lastSpokenKey = "";
            const uiSnap = getSnapshot();
            const status = uiSnap?.status || "idle";
            if ((status === "idle" || status === "completed" || status === "error") && options.onSubmitQuery) {
                await options.onSubmitQuery(transcript);
                return "handled";
            }
            if (status === "clarifying" && options.onAnswerClarification) {
                await options.onAnswerClarification(transcript);
                return "handled";
            }
            if (status === "confirming_plan" &&
                options.onConfirmPlan &&
                /^(confirm|start|yes|proceed|go ahead|begin)\b/i.test(transcript)) {
                await options.onConfirmPlan();
                return "handled";
            }
            if (status === "away_from_site" &&
                options.onReturnToTask &&
                /^(return|back|resume|go back)\b/i.test(transcript)) {
                await options.onReturnToTask();
                return "handled";
            }
            if ((status === "guiding" || status === "off_track_on_site") &&
                options.onAdvanceStep &&
                /^(next step|skip step|continue)\b/i.test(transcript)) {
                await options.onAdvanceStep();
                return "handled";
            }
            return "continue";
        },
        onAcceptedTranscript: (transcript, output) => {
            if (!evalOpen || !evalRunner.getCurrentCase())
                return;
            void evalRunner.recordHeard(transcript, output).then(() => renderEval());
        },
        onChange: renderVoice
    });
    let pressStartedAt = 0;
    pttBtn?.addEventListener("pointerdown", () => {
        if (pttBtn.disabled)
            return;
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
        if (!pressStartedAt)
            return;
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
        if (event.detail !== 0 || pttBtn.disabled)
            return;
        if (controller.getSnapshot().state === "listening") {
            controller.stopListening();
        }
        else {
            void controller.startListening();
        }
    });
    stopAudioBtn?.addEventListener("click", () => {
        spokenGuidanceEnabled = false;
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
        if (!fallbackInput)
            return;
        const text = fallbackInput.value;
        fallbackInput.value = "";
        void controller.submitTypedFallback(text);
    });
    evalToggleBtn?.addEventListener("click", () => {
        evalOpen = !evalOpen;
        if (!evalOpen) {
            evalRunner.restart();
        }
        renderEval();
    });
    evalForm?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!evalInput)
            return;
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
    const syncSnapshot = (snap) => {
        const enabled = Boolean(snap?.enabled);
        panelEnabled = enabled;
        if (!enabled) {
            spokenGuidanceEnabled = false;
            lastSpokenKey = "";
            controller.reset();
            return;
        }
        renderVoice(controller.getSnapshot());
        if (!spokenGuidanceEnabled || evalOpen)
            return;
        const spoken = buildSpokenGuidanceForSnapshot(snap);
        if (spoken && spoken.key !== lastSpokenKey) {
            lastSpokenKey = spoken.key;
            void controller.speakGuidance(spoken.text);
        }
    };
    return {
        syncSnapshot,
        syncEnabled(enabled) {
            syncSnapshot({ ...(getSnapshot() ?? {}), enabled });
        },
        getController() {
            return controller;
        }
    };
}
