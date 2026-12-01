import { CursorOverlay } from "../content/overlay.js";
import type { GuidanceLanguage } from "../content/guidance-view.js";

const state = document.querySelector<HTMLSelectElement>("#state")!;
const language = document.querySelector<HTMLSelectElement>("#language")!;
const target = document.querySelector<HTMLButtonElement>("#sample-target")!;
const events = document.querySelector<HTMLPreElement>("#events")!;
const overlay = new CursorOverlay();
const fixtures = {
  en: ["Apply for a bus pass", "Select the application button to start.", "This button opens the application form.", "Complete the verification yourself."],
  hi: ["बस पास के लिए आवेदन करें", "शुरू करने के लिए आवेदन बटन चुनें।", "यह बटन आवेदन फ़ॉर्म खोलता है।", "सत्यापन स्वयं पूरा करें।"],
  kn: ["ಬಸ್ ಪಾಸ್‌ಗೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಿ", "ಪ್ರಾರಂಭಿಸಲು ಅರ್ಜಿ ಬಟನ್ ಆಯ್ಕೆಮಾಡಿ.", "ಈ ಬಟನ್ ಅರ್ಜಿ ನಮೂನೆಯನ್ನು ತೆರೆಯುತ್ತದೆ.", "ಪರಿಶೀಲನೆಯನ್ನು ನೀವೇ ಪೂರ್ಣಗೊಳಿಸಿ."],
  ta: ["பேருந்து அட்டைக்கு விண்ணப்பிக்கவும்", "தொடங்க விண்ணப்பப் பொத்தானைத் தேர்ந்தெடுக்கவும்.", "இந்தப் பொத்தான் விண்ணப்பப் படிவத்தைத் திறக்கும்.", "சரிபார்ப்பை நீங்களே முடிக்கவும்."],
} as const;

function render(): void {
  const locale = language.value as GuidanceLanguage;
  const [taskGoal, hint, reason, pauseReason] = fixtures[locale];
  const selected = state.value;
  const confidence = selected === "high" || selected === "medium" ? selected : "low";
  overlay.show({
    taskGoal,
    steps: [{ targetSelector: "#sample-target", action: "click", hint, sensitivityClass: "normal" }],
  }, {
    target: selected === "missing" ? null : target, confidence, language: locale, reason,
    ...(selected === "paused" ? { pauseReason } : {}),
  });
}

function log(event: string, value?: string): void {
  events.textContent += JSON.stringify({ event, value }) + "\n";
}
overlay.onLost(async () => { log("onLost"); render(); return true; });
overlay.onLanguage(async (locale) => {
  log("onLanguage", locale);
  language.value = locale;
  render();
  return true;
});
overlay.onGoal(async (goal) => { log("onGoal", goal); render(); return true; });
state.addEventListener("change", render);
language.addEventListener("change", render);
render();
