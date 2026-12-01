// ============================================================
// PointWise — Ranker Feature Engineering & Deterministic Scoring
// Maintains 1:1 parity with ml/scripts/extract_mind2web.py,
// ml/scripts/build_playwright_rows.py, and ml/scripts/train_ranker.py.
// ============================================================

import type { SnapshotElement, Step } from "./types.js";

export type LgbTreeNode = number | readonly LgbTreeNode[];

export interface RankerWeights {
  model_id: string;
  dtype?: string;
  pooling?: string;
  model_type?: string;
  ranker_objective?: string;
  cross_encoder_id?: string;
  cross_encoder_top_k?: number;
  cross_encoder_alpha?: number;
  query_prefix: string;
  passage_prefix: string;
  feature_names: string[];
  scaler_mean?: number[];
  scaler_scale?: number[];
  coef?: number[];
  intercept?: number;
  trees?: LgbTreeNode[];
  metrics?: Record<string, number>;
}

const STOPWORDS = new Set([
  "the", "a", "an", "to", "on", "in", "of", "for", "my", "me", "i",
  "click", "press", "select", "choose", "button", "link", "field", "box", "and", "or",
]);
const TOKEN_RE = /[a-z0-9]+/g;

export function tokenizeList(text: string): string[] {
  const matches = (text || "").toLowerCase().match(TOKEN_RE) ?? [];
  return matches.filter((tok) => !STOPWORDS.has(tok));
}

export function tokenize(text: string): Set<string> {
  return new Set(tokenizeList(text));
}

export function exactPhraseMatch(goal: string, label: string): number {
  const gWords = tokenizeList(goal);
  const lWords = tokenizeList(label);
  if (gWords.length === 0 || lWords.length === 0) return 0;
  const gStr = gWords.join(" ");
  const lStr = lWords.join(" ");
  if ((lStr.length >= 3 && gStr.includes(lStr)) || (gStr.length >= 3 && lStr.includes(gStr))) {
    return 1;
  }
  return 0;
}

export function keywordOverlap(goal: string, label: string): number {
  const goalToks = tokenize(goal);
  if (goalToks.size === 0) return 0;
  const labelToks = tokenize(label);
  let hits = 0;
  for (const t of goalToks) {
    if (labelToks.has(t)) hits++;
  }
  return hits / goalToks.size;
}

export function keywordPrecision(goal: string, label: string): number {
  const labelToks = tokenize(label);
  if (labelToks.size === 0) return 0;
  const goalToks = tokenize(goal);
  let hits = 0;
  for (const t of goalToks) {
    if (labelToks.has(t)) hits++;
  }
  return hits / labelToks.size;
}

export interface PageCosineStats {
  maxCos: number;
  meanCos: number;
  stdCos: number;
  allCos: number[];
}

export function computePageCosineStats(cosineSims: number[]): PageCosineStats {
  if (cosineSims.length === 0) {
    return { maxCos: 0, meanCos: 0, stdCos: 1, allCos: [] };
  }
  let maxCos = -Infinity;
  let sum = 0;
  for (const c of cosineSims) {
    if (c > maxCos) maxCos = c;
    sum += c;
  }
  const meanCos = sum / cosineSims.length;
  let varSum = 0;
  for (const c of cosineSims) {
    const diff = c - meanCos;
    varSum += diff * diff;
  }
  const stdCos = Math.max(Math.sqrt(varSum / cosineSims.length), 1e-4);
  return { maxCos, meanCos, stdCos, allCos: cosineSims };
}

export function computeCosRankNorm(cosineSim: number, allCos: number[]): number {
  const n = allCos.length;
  if (n <= 1) return 1.0;
  let higherCount = 0;
  for (const c of allCos) {
    if (c > cosineSim) higherCount++;
  }
  return 1.0 - higherCount / (n - 1);
}

export function normalizeLabel(label: string): string {
  return (label || "").replace(/\s+/g, " ").trim().slice(0, 160);
}

function normalizedRole(el: SnapshotElement): {
  tag: string;
  role: string;
  inputType: string;
  label: string;
} {
  const tag = (el.tagName || "").toLowerCase();
  const rawRole = (el.role || "").toLowerCase();
  let role = "";
  if (rawRole === "a") {
    role = "link";
  } else if (rawRole) {
    role = rawRole;
  } else if (tag === "button") {
    role = "button";
  } else if (tag === "a") {
    role = "link";
  }
  const inputType = (el.inputType || "").toLowerCase();
  const label = normalizeLabel(el.label || "");
  return { tag, role, inputType, label };
}

export function buildSemanticText(el: SnapshotElement): string {
  const { tag, role, inputType, label } = normalizedRole(el);
  const ctx = el.context ? normalizeLabel(el.context).slice(0, 60) : "";
  return ctx
    ? `role=${role} tag=${tag} type=${inputType} label=${label} ctx=${ctx}`
    : `role=${role} tag=${tag} type=${inputType} label=${label}`;
}

export function buildCrossEncoderText(el: SnapshotElement): string {
  const { tag, role, inputType, label } = normalizedRole(el);
  const ctx = el.context ? normalizeLabel(el.context).slice(0, 60) : "";
  const kind = inputType ? `${tag} ${inputType}` : role || tag;
  const parts = [label, ctx].filter(Boolean);
  const text = parts.join(" — ");
  return kind ? `${text} [${kind}]` : text;
}

export function computeElementFeatures(
  el: SnapshotElement,
  taskGoal: string,
  cosineSim: number,
  pageStats?: PageCosineStats
): number[] {
  const { tag, role, inputType, label } = normalizedRole(el);
  const inViewport = el.inViewport ? 1 : 0;
  const disabled = el.disabled ? 1 : 0;
  const hasFileInput = el.hasFileInput || (tag === "input" && inputType === "file") ? 1 : 0;
  const isPrimaryControl = inputType === "submit" || role === "button" || tag === "button" ? 1 : 0;
  const width = Math.max(0, el.rect?.width ?? 0);
  const height = Math.max(0, el.rect?.height ?? 0);
  const logArea = Math.log1p(width * height);
  const overlap = keywordOverlap(taskGoal, label);
  const precision = keywordPrecision(taskGoal, label);
  const cosDiffMax = pageStats ? cosineSim - pageStats.maxCos : 0;
  const cosZscore = pageStats ? (cosineSim - pageStats.meanCos) / pageStats.stdCos : 0;
  const cosRankNorm = pageStats ? computeCosRankNorm(cosineSim, pageStats.allCos) : 1;
  const phraseMatch = exactPhraseMatch(taskGoal, label);
  const isInput =
    (tag === "input" &&
      inputType !== "submit" &&
      inputType !== "button" &&
      inputType !== "reset" &&
      inputType !== "image") ||
    tag === "textarea"
      ? 1
      : 0;
  const isLink = tag === "a" || role === "link" ? 1 : 0;
  const isSelect = tag === "select" || role === "combobox" ? 1 : 0;
  const labelLenLog = Math.log1p(label.length);

  return [
    cosineSim,
    inViewport,
    disabled,
    hasFileInput,
    isPrimaryControl,
    logArea,
    overlap,
    cosDiffMax,
    cosZscore,
    precision,
    cosRankNorm,
    phraseMatch,
    isInput,
    isLink,
    isSelect,
    labelLenLog,
  ];
}

function evalLgbTree(node: LgbTreeNode, features: number[]): number {
  let curr: LgbTreeNode = node;
  while (Array.isArray(curr)) {
    const featIdx = Number(curr[0] ?? 0);
    const threshold = Number(curr[1] ?? 0);
    const left = curr[2] ?? 0;
    const right = curr[3] ?? 0;
    const val = features[featIdx] ?? 0;
    curr = val <= threshold ? left : right;
  }
  return Number(curr);
}

export function scoreCandidate(features: number[], weights: RankerWeights): number {
  let z: number;
  if (weights.model_type === "lightgbm" && Array.isArray(weights.trees)) {
    z = weights.intercept ?? 0;
    for (const tree of weights.trees) {
      z += evalLgbTree(tree, features);
    }
  } else {
    const coef = weights.coef ?? [];
    const mean = weights.scaler_mean ?? [];
    const scaleArr = weights.scaler_scale ?? [];
    z = weights.intercept ?? 0;
    const len = Math.min(features.length, coef.length, mean.length, scaleArr.length);
    for (let i = 0; i < len; i++) {
      const scale = scaleArr[i] || 1;
      const xScaled = ((features[i] ?? 0) - (mean[i] ?? 0)) / scale;
      z += (coef[i] ?? 0) * xScaled;
    }
  }
  const clamped = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-clamped));
}

export function classifyAction(el: SnapshotElement): Step["action"] {
  const tag = (el.tagName || "").toLowerCase();
  const inputType = (el.inputType || "").toLowerCase();

  if (el.hasFileInput || (tag === "input" && inputType === "file")) {
    return "file-upload";
  }
  if (!el.inViewport) {
    return "scroll";
  }
  if (
    tag === "textarea" ||
    (tag === "input" && !["submit", "button", "reset", "checkbox", "radio", "file"].includes(inputType))
  ) {
    return "focus";
  }
  return "click";
}

export function dotProduct(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return sum;
}
