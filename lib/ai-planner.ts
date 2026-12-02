// ============================================================
// PointFlow — Hybrid ONNX SLM + Proxy Model Planner
// Ranks PointFlow DOM descriptors with the local offscreen
// ONNX model (bge-small + MiniLM cross-encoder + LGBMRanker)
// and routes via user's model choice (Hybrid / Local / Proxy).
// ============================================================

import { recordSlmInference } from "./diagnostics.js";
import {
  AI_PROXY_URL,
  DEFAULT_GEMINI_FALLBACK_MODEL,
  requestProxyNavigationDecision,
  type ProxyIndexedCandidate,
  type ProxyNavigationParams,
} from "./gemini-client.js";
import { sendToOffscreen } from "./offscreen-bridge.js";
import { classifyAction, normalizeLabel } from "./ranker-features.js";
import { loadExtensionSettings, type EngineMode } from "./settings.js";
import type {
  PointFlowAnalysisResult,
  PointFlowChoice,
  PointFlowElementDescriptor,
  PointFlowPageContext,
  SnapshotElement,
  Step,
} from "./types.js";

export interface RankedCandidate {
  index: number;
  element: SnapshotElement;
  score: number;
  action: Step["action"];
}

export interface PointFlowPlannerOptions {
  goal: string;
  pageContext: PointFlowPageContext | null;
  elements: PointFlowElementDescriptor[];
  navigationHistory?: { text?: string; url?: string }[];
  engineMode?: EngineMode;
  geminiModel?: string;
  aiProxyUrl?: string;
  rankCandidates?: (
    goal: string,
    elements: SnapshotElement[]
  ) => Promise<RankedCandidate[]>;
  proxyFallback?: (params: ProxyNavigationParams) => Promise<PointFlowAnalysisResult>;
}

const MIN_VIABLE_SCORE = 0.25;
const CONFIDENT_SINGLE_SCORE = 0.65;
const MEDIUM_SINGLE_SCORE = 0.45;
const AMBIGUITY_MIN_P1 = 0.45;
const AMBIGUITY_MIN_P2 = 0.4;
const AMBIGUITY_MAX_MARGIN = 0.08;

export interface MappedDescriptors {
  snapshotElements: SnapshotElement[];
  indexByPosition: number[];
  descriptorByIndex: Map<number, PointFlowElementDescriptor>;
}

function cleanElementLabel(el: PointFlowElementDescriptor): string {
  const primary = [
    el.text,
    el.ariaLabel,
    el.title,
    el.placeholder,
    el.name,
    el.id,
  ]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim());

  const combined = primary[0] ?? el.tag ?? "element";
  return normalizeLabel(combined) || el.tag || "element";
}

function cleanElementContext(el: PointFlowElementDescriptor): string {
  return [el.headingContext, el.formContext, el.sectionContext, el.contextText]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => normalizeLabel(v))
    .filter(Boolean)
    .slice(0, 3)
    .join(" · ");
}

export function toSnapshotElements(
  elements: PointFlowElementDescriptor[]
): MappedDescriptors {
  const snapshotElements: SnapshotElement[] = [];
  const indexByPosition: number[] = [];
  const descriptorByIndex = new Map<number, PointFlowElementDescriptor>();

  elements.forEach((el, pos) => {
    const elementIndex = typeof el.index === "number" ? el.index : pos;
    const tag = (el.tag || "div").toLowerCase();
    const role = (el.ariaRole || el.type || tag).toLowerCase();
    const label = cleanElementLabel(el);
    const context = cleanElementContext(el);

    descriptorByIndex.set(elementIndex, el);
    indexByPosition.push(elementIndex);
    snapshotElements.push({
      selector: el.id ? `#${el.id}` : `${tag}[data-pf-index="${elementIndex}"]`,
      role,
      label,
      ...(context ? { context } : {}),
      tagName: tag,
      ...(el.inputType ? { inputType: el.inputType } : {}),
      rect: el.rect ?? { x: 0, y: 0, width: 1, height: 1 },
      visible: el.isVisible !== false,
      inViewport: Boolean(el.isInViewport),
      disabled: el.isEnabled === false,
    });
  });

  return { snapshotElements, indexByPosition, descriptorByIndex };
}

async function rankViaOffscreen(
  taskGoal: string,
  elements: SnapshotElement[]
): Promise<RankedCandidate[]> {
  const startedAt = Date.now();
  const res = await sendToOffscreen<{
    ok: true;
    ranked: RankedCandidate[];
    telemetry?: { durationMs?: number; crossEncoderUsed?: boolean };
  }>({
    type: "RANK_ELEMENTS",
    taskGoal,
    elements,
  });
  void recordSlmInference({
    kind: "rank",
    durationMs: res.telemetry?.durationMs ?? Date.now() - startedAt,
    elementsCount: elements.length,
    ...(res.telemetry?.crossEncoderUsed ? { crossEncoderUsed: true } : {}),
  });
  return res.ranked;
}

function formatLocalInstruction(action: Step["action"], label: string): string {
  if (action === "focus") return `Enter details in "${label}"`;
  if (action === "file-upload") return `Choose a file in "${label}"`;
  if (action === "scroll") return `Scroll to "${label}"`;
  return `Click "${label}" to continue`;
}

function buildProxyCandidates(
  mapped: MappedDescriptors,
  ranked: RankedCandidate[]
): ProxyIndexedCandidate[] {
  const scoreByPos = new Map<number, number>();
  const orderedPositions: number[] = [];
  const seenPos = new Set<number>();

  for (const r of ranked) {
    scoreByPos.set(r.index, r.score);
    if (r.index >= 0 && r.index < mapped.snapshotElements.length && !seenPos.has(r.index)) {
      seenPos.add(r.index);
      orderedPositions.push(r.index);
    }
  }
  for (let i = 0; i < mapped.snapshotElements.length; i++) {
    if (!seenPos.has(i)) orderedPositions.push(i);
  }

  return orderedPositions.slice(0, 40).map((pos) => {
    const snap = mapped.snapshotElements[pos]!;
    const elementIndex = mapped.indexByPosition[pos] ?? pos;
    return {
      elementIndex,
      tag: snap.tagName,
      type: snap.inputType || snap.role,
      label: snap.label,
      ...(snap.context ? { context: snap.context } : {}),
      inViewport: Boolean(snap.inViewport),
      disabled: snap.disabled,
      localScore: Number((scoreByPos.get(pos) ?? 0).toFixed(4)),
    };
  });
}

function scaleLocalConfidence(p1: number, margin: number): number {
  if (p1 >= CONFIDENT_SINGLE_SCORE && margin >= 0.12) {
    return Math.min(0.99, Math.max(0.76, Number(p1.toFixed(2))));
  }
  if (p1 >= MEDIUM_SINGLE_SCORE && margin >= 0.05) {
    return Math.min(0.69, Math.max(0.48, Number(p1.toFixed(2))));
  }
  return Math.max(0.15, Math.min(0.44, Number(p1.toFixed(2))));
}

function buildLocalResult(
  goal: string,
  mapped: MappedDescriptors,
  validRanked: RankedCandidate[]
): PointFlowAnalysisResult {
  const top1 = validRanked[0];
  const top2 = validRanked[1];
  const p1 = top1?.score ?? 0;
  const p2 = top2?.score ?? 0;
  const margin = p1 - p2;

  if (!top1 || p1 < MIN_VIABLE_SCORE) {
    return {
      type: "none",
      plannerSource: "local",
      result: {
        message: `Could not find a matching element for "${goal}" on this page.`,
      },
    };
  }

  const label1 = normalizeLabel(top1.element.label) || top1.element.role || top1.element.tagName;
  const label2 = top2
    ? normalizeLabel(top2.element.label) || top2.element.role || top2.element.tagName
    : "";

  const isAmbiguous = Boolean(
    top2 &&
      p1 >= AMBIGUITY_MIN_P1 &&
      p2 >= AMBIGUITY_MIN_P2 &&
      margin < AMBIGUITY_MAX_MARGIN &&
      label1.toLowerCase() !== label2.toLowerCase()
  );

  if (isAmbiguous) {
    const choices: PointFlowChoice[] = validRanked
      .filter((c) => c.score >= AMBIGUITY_MIN_P2)
      .slice(0, 3)
      .map((c) => {
        const elementIndex = mapped.indexByPosition[c.index] ?? c.index;
        return {
          elementIndex,
          title: normalizeLabel(c.element.label) || c.element.role || c.element.tagName,
          ...(c.element.context ? { description: c.element.context } : {}),
          confidence: Number(Math.max(0.1, Math.min(0.95, c.score)).toFixed(2)),
        };
      });

    if (choices.length >= 2) {
      return {
        type: "multiple",
        plannerSource: "local",
        result: {
          choices,
          instruction: "Multiple elements match your goal — choose one on the page.",
        },
      };
    }
  }

  const elementIndex = mapped.indexByPosition[top1.index] ?? top1.index;
  const action = top1.action || classifyAction(top1.element);
  const confidence = scaleLocalConfidence(p1, margin);
  const pct = Math.round(p1 * 100);

  return {
    type: "single",
    plannerSource: "local",
    result: {
      elementIndex,
      instruction: formatLocalInstruction(action, label1),
      reason: `Matched locally via ONNX SLM (${pct}% relevance)${top1.element.context ? ` · ${top1.element.context}` : ""}.`,
      confidence,
      autoClick: confidence > 0.7,
    },
  };
}

export async function analyzePageForPointFlow(
  options: PointFlowPlannerOptions
): Promise<PointFlowAnalysisResult> {
  const goal = options.goal.trim();
  if (!goal || !Array.isArray(options.elements) || options.elements.length === 0) {
    return {
      type: "none",
      plannerSource: "local",
      result: {
        message: "No interactive elements were found on this page.",
      },
    };
  }

  const settings = await loadExtensionSettings().catch(() => null);
  const engineMode: EngineMode = options.engineMode ?? settings?.engineMode ?? "hybrid";
  const geminiModel = options.geminiModel ?? settings?.geminiModel ?? DEFAULT_GEMINI_FALLBACK_MODEL;
  const aiProxyUrl = options.aiProxyUrl ?? settings?.aiProxyUrl ?? AI_PROXY_URL;

  const mapped = toSnapshotElements(options.elements);
  let validRanked: RankedCandidate[] = [];

  if (engineMode !== "proxy") {
    const ranked = options.rankCandidates
      ? await options.rankCandidates(goal, mapped.snapshotElements)
      : await rankViaOffscreen(goal, mapped.snapshotElements);

    validRanked = [...ranked]
      .filter(
        (item) =>
          item?.element &&
          !item.element.disabled &&
          typeof item.score === "number" &&
          Number.isFinite(item.score)
      )
      .sort((a, b) => b.score - a.score);
  }

  const top1 = validRanked[0];
  const top2 = validRanked[1];
  const p1 = top1?.score ?? 0;
  const p2 = top2?.score ?? 0;
  const margin = p1 - p2;

  const localResult =
    engineMode !== "proxy" ? buildLocalResult(goal, mapped, validRanked) : null;

  const shouldCallProxy =
    engineMode === "proxy" ||
    (engineMode === "hybrid" &&
      (!top1 ||
        p1 < MEDIUM_SINGLE_SCORE ||
        localResult?.type === "multiple" ||
        (p1 < CONFIDENT_SINGLE_SCORE && margin < AMBIGUITY_MAX_MARGIN)));

  if (shouldCallProxy) {
    const proxyCaller = options.proxyFallback ?? requestProxyNavigationDecision;
    try {
      const proxyResult = await proxyCaller({
        model: geminiModel,
        proxyUrl: aiProxyUrl,
        goal,
        pageContext: options.pageContext,
        candidates: buildProxyCandidates(mapped, validRanked),
        ...(options.navigationHistory ? { navigationHistory: options.navigationHistory } : {}),
      });
      return proxyResult;
    } catch (err) {
      if (engineMode === "proxy") {
        throw err;
      }
      // In hybrid mode, gracefully fall back to the local SLM result
    }
  }

  return (
    localResult ?? {
      type: "none",
      plannerSource: "local",
      result: {
        message: "Could not identify a matching element on this page.",
      },
    }
  );
}
