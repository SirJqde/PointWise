import type { GuidanceLanguage } from "../lib/contracts.js";
export type { GuidanceLanguage } from "../lib/contracts.js";
import type { Plan } from "../lib/types.js";

export const guidanceLabels = {
  en: ["Step preview", "High", "Medium", "Low", "Why this step?", "I’m Lost", "Language", "Voice input", "Use goal", "Paused", "Target unavailable", "Listening…", "Voice unavailable. Type your goal instead.", "Goal", "Confidence", "Requesting guidance…", "Could not update guidance. Try again."],
  hi: ["चरण का पूर्वावलोकन", "उच्च", "मध्यम", "कम", "यह चरण क्यों?", "मुझे मदद चाहिए", "भाषा", "बोलकर लिखें", "लक्ष्य इस्तेमाल करें", "रुका हुआ", "लक्ष्य तत्व उपलब्ध नहीं है", "सुन रहा है…", "आवाज़ उपलब्ध नहीं है। अपना लक्ष्य लिखें।", "लक्ष्य", "विश्वास स्तर", "मार्गदर्शन माँगा जा रहा है…", "मार्गदर्शन अपडेट नहीं हुआ। फिर कोशिश करें।"],
  kn: ["ಹಂತದ ಮುನ್ನೋಟ", "ಹೆಚ್ಚು", "ಮಧ್ಯಮ", "ಕಡಿಮೆ", "ಈ ಹಂತ ಏಕೆ?", "ನನಗೆ ಸಹಾಯ ಬೇಕು", "ಭಾಷೆ", "ಧ್ವನಿ ಇನ್‌ಪುಟ್", "ಗುರಿ ಬಳಸಿ", "ವಿರಾಮ", "ಗುರಿ ಅಂಶ ಲಭ್ಯವಿಲ್ಲ", "ಆಲಿಸುತ್ತಿದೆ…", "ಧ್ವನಿ ಲಭ್ಯವಿಲ್ಲ. ನಿಮ್ಮ ಗುರಿಯನ್ನು ಟೈಪ್ ಮಾಡಿ.", "ಗುರಿ", "ವಿಶ್ವಾಸ ಮಟ್ಟ", "ಮಾರ್ಗದರ್ಶನ ಕೇಳಲಾಗುತ್ತಿದೆ…", "ಮಾರ್ಗದರ್ಶನ ನವೀಕರಿಸಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."],
  ta: ["படி முன்னோட்டம்", "அதிகம்", "நடுத்தரம்", "குறைவு", "இந்தப் படி ஏன்?", "எனக்கு உதவி தேவை", "மொழி", "குரல் உள்ளீடு", "இலக்கைப் பயன்படுத்தவும்", "இடைநிறுத்தம்", "இலக்கு கிடைக்கவில்லை", "கேட்கிறது…", "குரல் வசதி கிடைக்கவில்லை. இலக்கைத் தட்டச்சு செய்யவும்.", "இலக்கு", "நம்பிக்கை நிலை", "வழிகாட்டல் கோரப்படுகிறது…", "வழிகாட்டலைப் புதுப்பிக்க முடியவில்லை. மீண்டும் முயலவும்."],
} as const;


export interface GuidanceViewOptions {
  target: HTMLElement | null;
  stepIndex?: number;
  totalSteps?: number;
  confidence?: "high" | "medium" | "low";
  reason?: string;
  pauseReason?: string;
  language: GuidanceLanguage;
}

interface Recognition {
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}

export function createGuidancePreview(
  plan: Plan,
  options: GuidanceViewOptions,
  events: { onLost(): Promise<boolean>; onLanguage(language: GuidanceLanguage): Promise<boolean>; onGoal(goal: string): Promise<boolean> }
): { panel: HTMLElement; dispose(): void } {
  const [title, high, medium, low, why, lost, language, voice, useGoal, paused, missing, listening, unavailable, goalLabel, confidenceLabel, requesting, requestFailed] =
    guidanceLabels[options.language];
  const panel = document.createElement("section");
  panel.className = "pw-guidance-preview";
  panel.lang = options.language;
  for (const type of ["click", "keydown", "submit", "change"]) {
    panel.addEventListener(type, (event) => event.stopPropagation());
  }
  const heading = document.createElement("h2");
  heading.textContent = title;
  const badge = document.createElement("span");
  badge.className = "pw-guidance-confidence";
  if (options.confidence) {
    badge.dataset.confidence = options.confidence;
    badge.textContent = confidenceLabel + " · " + { high, medium, low }[options.confidence];
  }
  const instruction = document.createElement("p");
  const step = plan.steps[0];
  const isPaused = Boolean(options.pauseReason || step?.action === "pause" ||
    (step && step.sensitivityClass !== "normal"));
  instruction.textContent = isPaused ? [paused, options.pauseReason || step?.hint].filter(Boolean).join(" · ")
    : step?.hint ?? plan.error ?? plan.clarifyingQuestion ?? plan.taskGoal;
  panel.append(heading);
  if (options.confidence) panel.append(badge);
  panel.append(instruction);
  if (!options.target?.isConnected && !isPaused && step) {
    const notice = document.createElement("p");
    notice.textContent = missing;
    panel.append(notice);
  }
  if (options.reason) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = why;
    const explanation = document.createElement("p");
    explanation.textContent = options.reason;
    details.append(summary, explanation);
    panel.append(details);
  }
  const controls = document.createElement("div");
  controls.className = "pw-actions";
  const lostButton = document.createElement("button");
  lostButton.type = "button";
  lostButton.className = "pw-btn pw-btn-primary";
  lostButton.textContent = lost;
  lostButton.addEventListener("click", () => void request(events.onLost));
  const languages = document.createElement("select");
  languages.setAttribute("aria-label", language);
  const names = { en: "English", hi: "हिन्दी", kn: "ಕನ್ನಡ", ta: "தமிழ்" };
  for (const [code, name] of Object.entries(names)) {
    const option = document.createElement("option");
    option.value = code;
    option.textContent = name;
    languages.append(option);
  }
  languages.value = options.language;
  languages.addEventListener("change", () => {
    const code = languages.value as GuidanceLanguage;
    languages.value = options.language;
    if (code !== options.language) void request(() => events.onLanguage(code));
  });
  controls.append(lostButton, languages);
  const form = document.createElement("form");
  form.className = "pw-goal-form";
  const input = document.createElement("input");
  input.className = "pw-input";
  input.required = true;
  input.setAttribute("aria-label", goalLabel);
  input.placeholder = goalLabel;
  const submit = document.createElement("button");
  submit.className = "pw-btn";
  submit.textContent = useGoal;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (value) void request(() => events.onGoal(value));
  });
  const microphone = document.createElement("button");
  microphone.type = "button";
  microphone.className = "pw-btn";
  microphone.textContent = voice;
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  let requestPending = false;
  let disposed = false;
  async function request(send: () => Promise<boolean>): Promise<void> {
    if (requestPending || disposed) return;
    requestPending = true;
    const inputs = [lostButton, languages, submit];
    inputs.forEach((control) => { control.disabled = true; });
    status.textContent = requesting;
    try {
      if (await send()) return;
    } catch {
      // Keep the current preview available when the worker cannot accept the request.
    }
    if (!disposed) {
      status.textContent = requestFailed;
      inputs.forEach((control) => { control.disabled = false; });
      requestPending = false;
    }
  }
  const browser = window as Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  let recognition: Recognition | undefined;
  microphone.addEventListener("click", () => {
    const SpeechRecognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      status.textContent = unavailable;
      return;
    }
    const session = new SpeechRecognition();
    recognition = session;
    session.lang = { en: "en-IN", hi: "hi-IN", kn: "kn-IN", ta: "ta-IN" }[options.language];
    session.onresult = (event) => {
      input.value = event.results[0]?.[0]?.transcript ?? "";
      status.textContent = "";
      input.focus();
    };
    session.onerror = () => { status.textContent = unavailable; };
    session.onend = () => {
      microphone.disabled = false;
      if (status.textContent === listening) status.textContent = "";
    };
    status.textContent = listening;
    microphone.disabled = true;
    try {
      session.start();
    } catch {
      microphone.disabled = false;
      status.textContent = unavailable;
    }
  });
  form.append(input, microphone, submit);
  panel.append(controls, form, status);
  return {
    panel,
    dispose() {
      disposed = true;
      if (!recognition) return;
      recognition.onresult = recognition.onerror = recognition.onend = null;
      recognition.abort();
    },
  };
}
