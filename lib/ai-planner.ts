// ============================================================
// PointWise — Offline Local Ranker Planner
// Sends the scrubbed DOM snapshot to the MV3 offscreen ONNX
// embedding ranker, maps the top grounded candidate to a Step,
// derives confidence/ambiguity from score margins, renders
// localized templates, and preserves sensitivity pause gates.
// ============================================================

import { guidanceLanguages, type GuidanceLanguage } from "./contracts.js";
import {
  AI_PROXY_URL,
  DEFAULT_GEMINI_FALLBACK_MODEL,
  requestGeminiGroundedDecision,
  type GeminiFallbackParams,
  type GeminiGroundedDecision,
  type GeminiIndexedCandidate,
} from "./gemini-client.js";
import { sendToOffscreen } from "./offscreen-bridge.js";
import { classifyAction, normalizeLabel } from "./ranker-features.js";
import { scrubText } from "./scrubber.js";
import { detectSensitivity } from "./sensitivity.js";
import { loadExtensionSettings } from "./settings.js";
import type {
  Plan,
  ScrubbedSnapshot,
  SnapshotElement,
  Step,
} from "./types.js";

export interface RankedCandidate {
  index: number;
  element: SnapshotElement;
  score: number;
  action: Step["action"];
}

export interface AgentRunOptions {
  taskGoal: string;
  language?: GuidanceLanguage;
  lost?: boolean;
  visitedPages?: string[];
  pageUrl?: string;
  contextProvided?: boolean;
  enableGeminiFallback?: boolean;
  geminiProxyUrl?: string;
  geminiModel?: string;
  /** Optional Gemini fallback override used in unit tests */
  geminiFallback?: (params: GeminiFallbackParams) => Promise<GeminiGroundedDecision>;
  /** Optional ranker override used in unit tests */
  rankCandidates?: (
    taskGoal: string,
    elements: SnapshotElement[]
  ) => Promise<RankedCandidate[]>;
  /** Collects a scrubbed DOM snapshot of the active tab */
  guidePage: () => Promise<ScrubbedSnapshot | null>;
}

const MIN_VIABLE_SCORE = 0.25;
const AMBIGUITY_MIN_P1 = 0.45;
const AMBIGUITY_MIN_P2 = 0.4;
const AMBIGUITY_MAX_MARGIN = 0.08;

async function rankViaOffscreen(
  taskGoal: string,
  elements: SnapshotElement[]
): Promise<RankedCandidate[]> {
  const res = await sendToOffscreen<{ ok: true; ranked: RankedCandidate[] }>({
    type: "RANK_ELEMENTS",
    taskGoal,
    elements,
  });
  return res.ranked;
}

function formatActionHint(
  language: GuidanceLanguage,
  action: Step["action"],
  label: string
): string {
  const templates: Record<GuidanceLanguage, Record<Step["action"], string>> = {
    en: {
      click: `Click "${label}" to continue.`,
      focus: `Enter your details in "${label}".`,
      scroll: `Scroll to "${label}" and interact with it.`,
      "file-upload": `Choose a file to upload in "${label}".`,
      pause: `Sensitive step at "${label}" — please complete this yourself.`,
    },
    hi: {
      click: `आगे बढ़ने के लिए "${label}" पर क्लिक करें।`,
      focus: `"${label}" में अपना विवरण दर्ज करें।`,
      scroll: `"${label}" तक स्क्रॉल करें और उस पर क्लिक करें।`,
      "file-upload": `"${label}" में अपलोड करने के लिए फ़ाइल चुनें।`,
      pause: `"${label}" पर संवेदनशील चरण — कृपया इसे स्वयं पूरा करें।`,
    },
    kn: {
      click: `ಮುಂದುವರಿಸಲು "${label}" ಮೇಲೆ ಕ್ಲಿಕ್ ಮಾಡಿ.`,
      focus: `"${label}" ನಲ್ಲಿ ನಿಮ್ಮ ವಿವರಗಳನ್ನು ನಮೂದಿಸಿ.`,
      scroll: `"${label}" ಗೆ ಸ್ಕ್ರಾಲ್ ಮಾಡಿ ಮತ್ತು ಬಳಸಿ.`,
      "file-upload": `"${label}" ನಲ್ಲಿ ಅಪ್‌ಲೋಡ್ ಮಾಡಲು ಫೈಲ್ ಆಯ್ಕೆಮಾಡಿ.`,
      pause: `"${label}" ನಲ್ಲಿ ಸೂಕ್ಷ್ಮ ಹಂತ — ದಯವಿಟ್ಟು ನೀವೇ ಪೂರ್ಣಗೊಳಿಸಿ.`,
    },
    ta: {
      click: `தொடர "${label}" என்பதைக் கிளிக் செய்யவும்.`,
      focus: `"${label}" என்பதில் உங்கள் விவரங்களை உள்ளிடவும்.`,
      scroll: `"${label}" பகுதிக்குச் சென்று பயன்படுத்தவும்.`,
      "file-upload": `"${label}" இல் பதிவேற்ற கோப்பைத் தேர்ந்தெடுக்கவும்.`,
      pause: `"${label}" பகுதியில் முக்கியமான படி — தயவுசெய்து நீங்களே முடிக்கவும்.`,
    },
  };
  return templates[language][action];
}

function formatReason(
  language: GuidanceLanguage,
  goal: string,
  label: string,
  score: number,
  lost: boolean,
  origin: string
): string {
  const pct = Math.round(score * 100);
  if (lost && origin) {
    const lostTemplates: Record<GuidanceLanguage, string> = {
      en: `You are on ${origin}; "${label}" best matches your goal "${goal}" (${pct}% match).`,
      hi: `आप अभी ${origin} पर हैं; आपके लक्ष्य "${goal}" के लिए "${label}" सबसे उपयुक्त अगला कदम है (${pct}% मिलान)।`,
      kn: `ನೀವು ಪ್ರಸ್ತುತ ${origin} ನಲ್ಲಿದ್ದೀರಿ; "${goal}" ಗುರಿಗೆ "${label}" ಮುಂದಿನ ಸೂಕ್ತ ಹಂತವಾಗಿದೆ (${pct}% ಹೊಂದಾಣಿಕೆ).`,
      ta: `நீங்கள் தற்போது ${origin} இல் உள்ளீர்கள்; "${goal}" இலக்கிற்கு "${label}" அடுத்த பொருத்தமான படியாகும் (${pct}% பொருத்தம்).`,
    };
    return lostTemplates[language];
  }

  const normalTemplates: Record<GuidanceLanguage, string> = {
    en: `Best local match for "${goal}" on this page (${pct}% match).`,
    hi: `इस पृष्ठ पर "${goal}" के लिए सबसे उपयुक्त मिलान (${pct}% मिलान)।`,
    kn: `ಈ ಪುಟದಲ್ಲಿ "${goal}" ಗಾಗಿ ಅತ್ಯುತ್ತಮ ಸ್ಥಳೀಯ ಹೊಂದಾಣಿಕೆ (${pct}% ಹೊಂದಾಣಿಕೆ).`,
    ta: `இந்தப் பக்கத்தில் "${goal}" என்பதற்கான சிறந்த பொருத்தம் (${pct}% பொருத்தம்).`,
  };
  return normalTemplates[language];
}

function formatClarifyingQuestion(
  language: GuidanceLanguage,
  label1: string,
  label2: string
): string {
  const templates: Record<GuidanceLanguage, string> = {
    en: `Did you mean "${label1}" or "${label2}"?`,
    hi: `क्या आपका मतलब "${label1}" या "${label2}" से है?`,
    kn: `ನಿಮ್ಮ ಉದ್ದೇಶ "${label1}" ಅಥವಾ "${label2}" ಆಗಿದೆಯೇ?`,
    ta: `நீங்கள் "${label1}" அல்லது "${label2}" என்பதைத் தேர்ந்தெடுக்க விரும்புகிறீர்களா?`,
  };
  return templates[language];
}

function formatLocalizedError(
  language: GuidanceLanguage,
  kind: "empty" | "no_match" | "runtime"
): string {
  const messages: Record<GuidanceLanguage, Record<"empty" | "no_match" | "runtime", string>> = {
    en: {
      empty: "No interactive elements were found on this page yet.",
      no_match: "Could not find matching interactive elements for this task on the page.",
      runtime: "Local guidance model couldn’t prepare a plan. Try again.",
    },
    hi: {
      empty: "इस पृष्ठ पर अभी तक कोई इंटरैक्टिव तत्व नहीं मिला।",
      no_match: "इस कार्य के लिए पृष्ठ पर कोई मेल खाने वाला तत्व नहीं मिला।",
      runtime: "स्थानीय मॉडल योजना तैयार नहीं कर सका। फिर कोशिश करें।",
    },
    kn: {
      empty: "ಈ ಪುಟದಲ್ಲಿ ಇನ್ನೂ ಯಾವುದೇ ಸಂವಾದಾತ್ಮಕ ಅಂಶಗಳು ಕಂಡುಬಂದಿಲ್ಲ.",
      no_match: "ಈ ಕಾರ್ಯಕ್ಕೆ ಹೊಂದಾಣಿಕೆಯಾಗುವ ಅಂಶಗಳು ಪುಟದಲ್ಲಿ ಕಂಡುಬಂದಿಲ್ಲ.",
      runtime: "ಸ್ಥಳೀಯ ಮಾರ್ಗದರ್ಶನ ಮಾದರಿ ಯೋಜನೆಯನ್ನು ಸಿದ್ಧಪಡಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
    },
    ta: {
      empty: "இந்தப் பக்கத்தில் இன்னும் தொடர்பு கொள்ளக்கூடிய கூறுகள் எதுவும் காணப்படவில்லை.",
      no_match: "இந்தப் பணிக்கான பொருத்தமான கூறுகள் பக்கத்தில் கிடைக்கவில்லை.",
      runtime: "உள்ளூர் வழிகாட்டுதல் மாதிரியால் திட்டத்தை உருவாக்க முடியவில்லை. மீண்டும் முயலவும்.",
    },
  };
  return messages[language][kind];
}

function deriveConfidence(p1: number, p2: number): "high" | "medium" | "low" {
  const margin = p1 - p2;
  if (p1 >= 0.72 && margin >= 0.15) return "high";
  if (p1 >= 0.45 && margin >= 0.05) return "medium";
  return "low";
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

function buildIndexedCandidatesForGemini(
  snapshot: ScrubbedSnapshot,
  validRanked: RankedCandidate[]
): GeminiIndexedCandidate[] {
  const rankMap = new Map<number, number>();
  for (const r of validRanked) {
    rankMap.set(r.index, r.score);
  }
  const orderedIndices: number[] = [];
  const seen = new Set<number>();
  for (const r of validRanked) {
    if (r.index >= 0 && r.index < snapshot.elements.length && !seen.has(r.index)) {
      seen.add(r.index);
      orderedIndices.push(r.index);
    }
  }
  for (let i = 0; i < snapshot.elements.length; i++) {
    if (!seen.has(i)) orderedIndices.push(i);
  }

  return orderedIndices.slice(0, 40).map((idx) => {
    const el = snapshot.elements[idx]!;
    return {
      elementIndex: idx,
      tagName: el.tagName,
      role: el.role,
      ...(el.inputType ? { inputType: el.inputType } : {}),
      label: normalizeLabel(el.label),
      ...(el.context ? { context: normalizeLabel(el.context) } : {}),
      inViewport: Boolean(el.inViewport),
      disabled: Boolean(el.disabled),
      localScore: Number((rankMap.get(idx) ?? 0).toFixed(4)),
    };
  });
}

function formatErrorRecovery(language: GuidanceLanguage, label: string): string {
  const templates: Record<GuidanceLanguage, string> = {
    en: `If "${label}" moved or hasn't loaded yet, scroll slightly or click Re-scan.`,
    hi: `यदि "${label}" हिल गया है या लोड नहीं हुआ है, तो थोड़ा स्क्रॉल करें या Re-scan पर क्लिक करें।`,
    kn: `"${label}" ಸ್ಥಳಾಂತರವಾಗಿದ್ದರೆ ಅಥವಾ ಲೋಡ್ ಆಗದಿದ್ದರೆ, ಸ್ವಲ್ಪ ಸ್ಕ್ರಾಲ್ ಮಾಡಿ ಅಥವಾ Re-scan ಕ್ಲಿಕ್ ಮಾಡಿ.`,
    ta: `"${label}" நகர்ந்திருந்தால் அல்லது ஏற்றப்படாவிட்டால், சிறிது ஸ்க்ரோல் செய்யவும் அல்லது Re-scan கிளிக் செய்யவும்.`,
  };
  return templates[language];
}

function buildStepFromElement(
  el: SnapshotElement,
  preferredAction: Step["action"],
  language: GuidanceLanguage,
  snapshot: ScrubbedSnapshot
): Step {
  const sensitivityClass = detectSensitivity(
    `${el.label} ${el.role} ${el.tagName} ${el.context ?? ""}`,
    `${snapshot.title} ${snapshot.url}`
  );
  const action: Step["action"] = sensitivityClass !== "normal" ? "pause" : preferredAction;
  const label = normalizeLabel(el.label) || el.role || el.tagName;
  const ctx = el.context ? normalizeLabel(el.context) : "";
  const baseHint = formatActionHint(language, action, label);
  const decoratedHint =
    ctx && !label.toLowerCase().includes(ctx.toLowerCase()) && baseHint.length + ctx.length + 6 <= 140
      ? `${baseHint.replace(/\.$/, "")} (${ctx}).`
      : baseHint;

  return {
    targetSelector: el.selector,
    action,
    hint: decoratedHint.slice(0, 140),
    errorRecovery: formatErrorRecovery(language, label),
    sensitivityClass,
    ...(el.label ? { fallbackLabel: el.label } : {}),
  };
}

function collectPlanCandidates(
  top1: RankedCandidate,
  validRanked: RankedCandidate[],
  snapshot: ScrubbedSnapshot
): RankedCandidate[] {
  // Multi-step form assistance: when the primary target is an input/upload on a multi-element page,
  // pair strongly aligned companion fields and the primary submit button (ordered fields -> submit CTA).
  if (
    snapshot.elements.length < 3 ||
    (top1.action !== "focus" && top1.action !== "file-upload")
  ) {
    return [top1];
  }

  const chosen: RankedCandidate[] = [top1];
  const seen = new Set<string>([top1.element.selector]);

  for (const cand of validRanked.slice(1)) {
    if (chosen.length >= 3) break;
    if (cand.score < 0.58 || cand.element.disabled) continue;
    if (seen.has(cand.element.selector)) continue;
    if (cand.action === "focus" || cand.action === "file-upload" || cand.action === "click") {
      seen.add(cand.element.selector);
      chosen.push(cand);
    }
  }

  const fillSteps = chosen.filter((c) => c.action !== "click");
  const clickSteps = chosen.filter((c) => c.action === "click");
  return [...fillSteps, ...clickSteps].slice(0, 3);
}

async function tryGeminiConfidenceFallback(
  options: AgentRunOptions,
  snapshot: ScrubbedSnapshot,
  validRanked: RankedCandidate[],
  language: GuidanceLanguage
): Promise<Plan | null> {
  const settings = await loadExtensionSettings().catch(() => null);
  const hasChromeStorage =
    typeof chrome !== "undefined" && Boolean(chrome.storage?.local);
  const enabled =
    Boolean(options.geminiFallback) ||
    options.enableGeminiFallback === true ||
    (options.enableGeminiFallback !== false &&
      hasChromeStorage &&
      (settings?.enableGeminiFallback ?? true));

  if (!enabled) {
    return null;
  }

  const caller = options.geminiFallback ?? requestGeminiGroundedDecision;
  let decision: GeminiGroundedDecision;
  try {
    decision = await caller({
      model: options.geminiModel ?? settings?.geminiModel ?? DEFAULT_GEMINI_FALLBACK_MODEL,
      proxyUrl: options.geminiProxyUrl ?? settings?.aiProxyUrl ?? AI_PROXY_URL,
      taskGoal: scrubText(options.taskGoal),
      pageUrl: options.pageUrl || snapshot.url,
      pageTitle: scrubText(snapshot.title),
      language,
      candidates: buildIndexedCandidatesForGemini(snapshot, validRanked),
    });
  } catch {
    return null;
  }

  if (!decision || typeof decision !== "object") return null;

  if (decision.status === "cannot_answer") {
    return {
      taskGoal: options.taskGoal,
      steps: [],
      plannerSource: "gemini-fallback",
      error: formatLocalizedError(language, "no_match"),
      recovery: "rescan",
    };
  }

  if (
    decision.status === "ambiguous" &&
    !options.contextProvided &&
    Number.isInteger(decision.elementIndex) &&
    Number.isInteger(decision.altElementIndex)
  ) {
    const el1 = snapshot.elements[decision.elementIndex!];
    const el2 = snapshot.elements[decision.altElementIndex!];
    if (el1 && el2 && decision.elementIndex !== decision.altElementIndex) {
      const l1 = normalizeLabel(el1.label) || el1.role || el1.tagName;
      const l2 = normalizeLabel(el2.label) || el2.role || el2.tagName;
      return {
        taskGoal: options.taskGoal,
        steps: [],
        plannerSource: "gemini-fallback",
        needsContext: true,
        clarifyingQuestion:
          decision.clarifyingQuestion?.trim() || formatClarifyingQuestion(language, l1, l2),
      };
    }
  }

  if (decision.status !== "selected" || !Number.isInteger(decision.elementIndex)) {
    return null;
  }

  const candidateIndices = [
    decision.elementIndex!,
    ...(Array.isArray(decision.nextElementIndices) ? decision.nextElementIndices : []),
  ];
  const rawSteps: Step[] = [];
  const seenIndices = new Set<number>();

  for (const idx of candidateIndices) {
    if (!Number.isInteger(idx) || seenIndices.has(idx)) continue;
    const chosen = snapshot.elements[idx];
    if (!chosen || chosen.disabled) {
      if (idx === decision.elementIndex) return null;
      continue;
    }
    seenIndices.add(idx);
    rawSteps.push(buildStepFromElement(chosen, classifyAction(chosen), language, snapshot));
    if (rawSteps.length >= 3) break;
  }

  const grounded = normalizeAndGroundSteps(rawSteps, snapshot.elements);
  if (grounded.length === 0) return null;

  const firstChosen = snapshot.elements[decision.elementIndex!]!;
  const label = normalizeLabel(firstChosen.label) || firstChosen.role || firstChosen.tagName;

  return {
    taskGoal: options.taskGoal,
    steps: grounded,
    confidence: "medium",
    plannerSource: "gemini-fallback",
    reason:
      (typeof decision.reason === "string" && decision.reason.trim()) ||
      formatActionHint(language, grounded[0]!.action, label),
  };
}

/**
 * Runs the offline local ONNX + LGBMRanker planner, escalating to
 * proxy-backed Gemini fallback only when local confidence is low or ambiguous.
 */
export async function runAiPlanner(options: AgentRunOptions): Promise<Plan> {
  const language: GuidanceLanguage = options.language ?? "en";

  const snapshot = await options.guidePage();
  if (!snapshot || snapshot.elements.length === 0) {
    return {
      taskGoal: options.taskGoal,
      steps: [],
      plannerSource: "local",
      error: formatLocalizedError(language, "empty"),
      recovery: "rescan",
    };
  }

  let ranked: RankedCandidate[];
  try {
    ranked = options.rankCandidates
      ? await options.rankCandidates(options.taskGoal, snapshot.elements)
      : await rankViaOffscreen(options.taskGoal, snapshot.elements);
  } catch {
    return {
      taskGoal: options.taskGoal,
      steps: [],
      plannerSource: "local",
      error: formatLocalizedError(language, "runtime"),
      recovery: "retry",
    };
  }

  const validRanked = [...ranked]
    .filter((item) => item?.element?.selector && typeof item.score === "number")
    .sort((a, b) => b.score - a.score);

  const top1 = validRanked[0];
  const top2 = validRanked[1];
  const p1 = top1?.score ?? 0;
  const p2 = top2?.score ?? 0;
  const margin = p1 - p2;

  const label1 = top1
    ? normalizeLabel(top1.element.label) || top1.element.role || top1.element.tagName
    : "";
  const label2 = top2
    ? normalizeLabel(top2.element.label) || top2.element.role || top2.element.tagName
    : "";

  const isAmbiguous = Boolean(
    !options.contextProvided &&
      top1 &&
      top2 &&
      p1 >= AMBIGUITY_MIN_P1 &&
      p2 >= AMBIGUITY_MIN_P2 &&
      margin < AMBIGUITY_MAX_MARGIN &&
      label1.toLowerCase() !== label2.toLowerCase()
  );
  const localConfidence = deriveConfidence(p1, p2);
  const localUncertain =
    !top1 || top1.score < MIN_VIABLE_SCORE || isAmbiguous || localConfidence === "low";

  if (localUncertain) {
    const geminiPlan = await tryGeminiConfidenceFallback(options, snapshot, validRanked, language);
    if (geminiPlan) return geminiPlan;
  }

  if (!top1 || top1.score < MIN_VIABLE_SCORE) {
    return {
      taskGoal: options.taskGoal,
      steps: [],
      plannerSource: "local",
      error: formatLocalizedError(language, "no_match"),
      recovery: "rescan",
    };
  }

  if (isAmbiguous) {
    return {
      taskGoal: options.taskGoal,
      steps: [],
      plannerSource: "local",
      needsContext: true,
      clarifyingQuestion: formatClarifyingQuestion(language, label1, label2),
    };
  }

  const plannedCandidates = collectPlanCandidates(top1, validRanked, snapshot);
  const rawSteps = plannedCandidates.map((cand) =>
    buildStepFromElement(cand.element, cand.action, language, snapshot)
  );

  const groundedSteps = normalizeAndGroundSteps(rawSteps, snapshot.elements);
  if (groundedSteps.length === 0) {
    return {
      taskGoal: options.taskGoal,
      steps: [],
      plannerSource: "local",
      error: formatLocalizedError(language, "no_match"),
      recovery: "rescan",
    };
  }

  const origin = safeOrigin(options.pageUrl || snapshot.url);
  const reason = formatReason(
    language,
    options.taskGoal,
    label1,
    p1,
    Boolean(options.lost),
    origin
  );

  return {
    taskGoal: options.taskGoal,
    steps: groundedSteps,
    confidence: localConfidence,
    plannerSource: "local",
    reason,
  };
}

/**
 * Strictly grounds every step against actual elements present in the
 * snapshot — preventing hallucinated selectors.
 */
export function normalizeAndGroundSteps(
  steps: Step[],
  elements: SnapshotElement[]
): Step[] {
  const bySelector = new Map(elements.map((el) => [el.selector, el]));

  const valid: Step[] = [];
  for (const s of steps) {
    if (!s || typeof s.targetSelector !== "string" || !s.hint) continue;
    const sel = s.targetSelector.trim();
    let matched = bySelector.get(sel);

    // Allow exact fallback label match if selector whitespace shifted
    if (!matched && s.fallbackLabel) {
      const targetLbl = s.fallbackLabel.trim().toLowerCase();
      if (targetLbl) {
        matched = elements.find((el) => el.label.trim().toLowerCase() === targetLbl);
      }
    }

    if (!matched) continue;

    const step: Step = {
      targetSelector: matched.selector,
      action: s.action || "click",
      hint: s.hint.slice(0, 140),
      sensitivityClass: s.sensitivityClass || "normal",
    };
    if (matched.label) step.fallbackLabel = matched.label;
    if (s.errorRecovery !== undefined) step.errorRecovery = s.errorRecovery;

    valid.push(step);
    if (valid.length >= 4) break;
  }

  return valid;
}

/** Preserved for sandbox compatibility. */
export function buildAgentSystemPrompt(
  taskGoal: string,
  pageUrl: string,
  contextProvided: boolean
): string {
  return `PointWise goal: "${taskGoal}" | URL: ${pageUrl} | Context: ${contextProvided} | Languages: ${Object.values(guidanceLanguages).join(", ")}`;
}
