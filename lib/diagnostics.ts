// ============================================================
// PointWise — Runtime Diagnostics & Telemetry
// Tracks API calls, local ONNX SLM inferences, plan routing,
// DOM scan activity, session durations, and heap memory samples.
// ============================================================

import type { Plan } from "./types.js";

export type ApiCallCategory = "gemini" | "search" | "trust";

export interface MemorySample {
  usedBytes: number;
  totalBytes: number;
  limitBytes: number;
}

export interface OffscreenDiagnostics {
  active: boolean;
  extractorLoaded: boolean;
  crossEncoderLoaded: boolean;
  inferenceCount: number;
  avgInferenceMs: number | null;
  lastInferenceMs: number | null;
  memory: MemorySample | null;
}

export interface DiagnosticsState {
  apiCalls: {
    total: number;
    gemini: number;
    search: number;
    trust: number;
    failed: number;
    lastCallAt?: number;
  };
  slm: {
    inferences: number;
    rankRuns: number;
    embedRuns: number;
    totalInferenceMs: number;
    lastInferenceMs?: number;
    elementsRanked: number;
    lastElementsCount?: number;
    crossEncoderRuns: number;
  };
  plans: {
    total: number;
    local: number;
    geminiFallback: number;
    errors: number;
    stepsCompleted: number;
    lastConfidence?: "high" | "medium" | "low";
    lastPlannerMs?: number;
  };
  lastSessionDurationMs?: number;
  updatedAt: number;
}

export interface DiagnosticsSnapshot {
  state: DiagnosticsState;
  sessionOn: boolean;
  sessionCreatedAt: number | null;
  sessionGuiding: boolean;
  swMemory: MemorySample | null;
  offscreen: OffscreenDiagnostics;
  storageBytes: {
    local: number | null;
    session: number | null;
  };
  collectedAt: number;
}

export const DIAGNOSTICS_STORAGE_KEY = "pw_diagnostics_v1";

interface PerformanceWithMemory {
  memory?: {
    usedJSHeapSize?: number;
    totalJSHeapSize?: number;
    jsHeapSizeLimit?: number;
  };
}

export function createDefaultDiagnosticsState(now = Date.now()): DiagnosticsState {
  return {
    apiCalls: {
      total: 0,
      gemini: 0,
      search: 0,
      trust: 0,
      failed: 0,
    },
    slm: {
      inferences: 0,
      rankRuns: 0,
      embedRuns: 0,
      totalInferenceMs: 0,
      elementsRanked: 0,
      crossEncoderRuns: 0,
    },
    plans: {
      total: 0,
      local: 0,
      geminiFallback: 0,
      errors: 0,
      stepsCompleted: 0,
    },
    updatedAt: now,
  };
}

function asNonNegInt(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : fallback;
}

export function sanitizeDiagnosticsState(raw: unknown): DiagnosticsState {
  const base = createDefaultDiagnosticsState();
  if (!raw || typeof raw !== "object") return base;

  const src = raw as Partial<DiagnosticsState>;
  const api = src.apiCalls;
  if (api && typeof api === "object") {
    base.apiCalls.total = asNonNegInt(api.total);
    base.apiCalls.gemini = asNonNegInt(api.gemini);
    base.apiCalls.search = asNonNegInt(api.search);
    base.apiCalls.trust = asNonNegInt(api.trust);
    base.apiCalls.failed = asNonNegInt(api.failed);
    if (typeof api.lastCallAt === "number" && Number.isFinite(api.lastCallAt)) {
      base.apiCalls.lastCallAt = api.lastCallAt;
    }
  }

  const slm = src.slm;
  if (slm && typeof slm === "object") {
    base.slm.inferences = asNonNegInt(slm.inferences);
    base.slm.rankRuns = asNonNegInt(slm.rankRuns);
    base.slm.embedRuns = asNonNegInt(slm.embedRuns);
    base.slm.totalInferenceMs = asNonNegInt(slm.totalInferenceMs);
    base.slm.elementsRanked = asNonNegInt(slm.elementsRanked);
    base.slm.crossEncoderRuns = asNonNegInt(slm.crossEncoderRuns);
    if (typeof slm.lastInferenceMs === "number" && Number.isFinite(slm.lastInferenceMs)) {
      base.slm.lastInferenceMs = asNonNegInt(slm.lastInferenceMs);
    }
    if (typeof slm.lastElementsCount === "number" && Number.isFinite(slm.lastElementsCount)) {
      base.slm.lastElementsCount = asNonNegInt(slm.lastElementsCount);
    }
  }

  const plans = src.plans;
  if (plans && typeof plans === "object") {
    base.plans.total = asNonNegInt(plans.total);
    base.plans.local = asNonNegInt(plans.local);
    base.plans.geminiFallback = asNonNegInt(plans.geminiFallback);
    base.plans.errors = asNonNegInt(plans.errors);
    base.plans.stepsCompleted = asNonNegInt(plans.stepsCompleted);
    if (
      plans.lastConfidence === "high" ||
      plans.lastConfidence === "medium" ||
      plans.lastConfidence === "low"
    ) {
      base.plans.lastConfidence = plans.lastConfidence;
    }
    if (typeof plans.lastPlannerMs === "number" && Number.isFinite(plans.lastPlannerMs)) {
      base.plans.lastPlannerMs = asNonNegInt(plans.lastPlannerMs);
    }
  }

  if (
    typeof src.lastSessionDurationMs === "number" &&
    Number.isFinite(src.lastSessionDurationMs)
  ) {
    base.lastSessionDurationMs = asNonNegInt(src.lastSessionDurationMs);
  }
  if (typeof src.updatedAt === "number" && Number.isFinite(src.updatedAt)) {
    base.updatedAt = src.updatedAt;
  }

  return base;
}

export function readMemorySample(perf: unknown = globalThis.performance): MemorySample | null {
  const mem = (perf as PerformanceWithMemory | undefined)?.memory;
  if (
    !mem ||
    typeof mem.usedJSHeapSize !== "number" ||
    typeof mem.totalJSHeapSize !== "number" ||
    typeof mem.jsHeapSizeLimit !== "number" ||
    !Number.isFinite(mem.usedJSHeapSize)
  ) {
    return null;
  }
  return {
    usedBytes: mem.usedJSHeapSize,
    totalBytes: mem.totalJSHeapSize,
    limitBytes: mem.jsHeapSizeLimit,
  };
}

let updateQueue: Promise<unknown> = Promise.resolve();
let memoryFallbackState: DiagnosticsState = createDefaultDiagnosticsState();

function hasChromeLocalStorage(): boolean {
  return (
    typeof chrome !== "undefined" &&
    typeof chrome.storage?.local?.get === "function" &&
    typeof chrome.storage?.local?.set === "function"
  );
}

function readLocalState(): Promise<DiagnosticsState> {
  if (!hasChromeLocalStorage()) {
    return Promise.resolve(sanitizeDiagnosticsState(memoryFallbackState));
  }
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get(DIAGNOSTICS_STORAGE_KEY, (items) => {
        resolve(sanitizeDiagnosticsState(items?.[DIAGNOSTICS_STORAGE_KEY]));
      });
    } catch {
      resolve(sanitizeDiagnosticsState(memoryFallbackState));
    }
  });
}

function writeLocalState(state: DiagnosticsState): Promise<void> {
  if (!hasChromeLocalStorage()) {
    memoryFallbackState = sanitizeDiagnosticsState(state);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      chrome.storage.local.set({ [DIAGNOSTICS_STORAGE_KEY]: state }, () => resolve());
    } catch {
      memoryFallbackState = sanitizeDiagnosticsState(state);
      resolve();
    }
  });
}

function enqueueMutation(
  mutator: (state: DiagnosticsState) => DiagnosticsState | void
): Promise<DiagnosticsState> {
  const next = updateQueue.then(async () => {
    const current = await readLocalState();
    const result = mutator(current) ?? current;
    result.updatedAt = Date.now();
    await writeLocalState(result);
    return result;
  });
  updateQueue = next.catch(() => {});
  return next;
}

export function loadDiagnosticsState(): Promise<DiagnosticsState> {
  const next = updateQueue.then(() => readLocalState());
  updateQueue = next.catch(() => {});
  return next;
}

export function resetDiagnosticsState(): Promise<DiagnosticsState> {
  return enqueueMutation(() => createDefaultDiagnosticsState());
}

export async function recordApiCall(category: ApiCallCategory, ok: boolean): Promise<void> {
  await enqueueMutation((state) => {
    state.apiCalls.total += 1;
    state.apiCalls[category] += 1;
    if (!ok) state.apiCalls.failed += 1;
    state.apiCalls.lastCallAt = Date.now();
  }).catch(() => {});
}

export async function trackedFetch(
  category: ApiCallCategory,
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  try {
    const res = await (init ? fetch(input, init) : fetch(input));
    void recordApiCall(category, res.ok);
    return res;
  } catch (err) {
    void recordApiCall(category, false);
    throw err;
  }
}

export async function recordSlmInference(opts: {
  kind: "rank" | "embed";
  durationMs: number;
  elementsCount?: number;
  crossEncoderUsed?: boolean;
}): Promise<void> {
  const duration = Math.max(0, Math.round(opts.durationMs));
  await enqueueMutation((state) => {
    state.slm.inferences += 1;
    if (opts.kind === "rank") state.slm.rankRuns += 1;
    else state.slm.embedRuns += 1;
    state.slm.totalInferenceMs += duration;
    state.slm.lastInferenceMs = duration;
    if (typeof opts.elementsCount === "number" && opts.elementsCount > 0) {
      state.slm.elementsRanked += Math.round(opts.elementsCount);
      state.slm.lastElementsCount = Math.round(opts.elementsCount);
    }
    if (opts.crossEncoderUsed) {
      state.slm.crossEncoderRuns += 1;
    }
  }).catch(() => {});
}

export async function recordPlanOutcome(
  outcome:
    | Pick<Plan, "plannerSource" | "confidence"> & { error?: string; steps?: unknown[]; needsContext?: boolean }
    | {
        source: "local" | "proxy";
        resultType: "single" | "multiple" | "none" | "completed";
        confidence?: "high" | "medium" | "low";
        error?: boolean;
      },
  durationMs?: number
): Promise<void> {
  if ("needsContext" in outcome && outcome.needsContext) return;

  await enqueueMutation((state) => {
    state.plans.total += 1;
    if ("resultType" in outcome) {
      if (outcome.error || outcome.resultType === "none") {
        state.plans.errors += 1;
      } else if (outcome.source === "proxy") {
        state.plans.geminiFallback += 1;
      } else {
        state.plans.local += 1;
      }
      if (outcome.confidence) {
        state.plans.lastConfidence = outcome.confidence;
      }
    } else {
      if (outcome.error || (outcome.steps && outcome.steps.length === 0)) {
        state.plans.errors += 1;
      } else if (outcome.plannerSource === "gemini-fallback" || outcome.plannerSource === "proxy") {
        state.plans.geminiFallback += 1;
      } else {
        state.plans.local += 1;
      }
      if (outcome.confidence) {
        state.plans.lastConfidence = outcome.confidence;
      }
    }
    if (typeof durationMs === "number" && Number.isFinite(durationMs)) {
      state.plans.lastPlannerMs = Math.max(0, Math.round(durationMs));
    }
  }).catch(() => {});
}

export async function recordStepCompleted(delta = 1): Promise<void> {
  if (delta <= 0) return;
  await enqueueMutation((state) => {
    state.plans.stepsCompleted += Math.round(delta);
  }).catch(() => {});
}

export async function recordSessionEnded(durationMs: number): Promise<void> {
  await enqueueMutation((state) => {
    state.lastSessionDurationMs = Math.max(0, Math.round(durationMs));
  }).catch(() => {});
}

// ── Formatting & aggregation helpers for the UI ──────────────

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatBytesMb(bytes: number): string {
  const mb = Math.max(0, bytes) / (1024 * 1024);
  if (mb > 0 && mb < 0.1) return "< 0.1 MB";
  return `${mb.toFixed(1)} MB`;
}

export function formatStorageSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function computeCombinedRam(
  uiMemory: MemorySample | null,
  swMemory: MemorySample | null,
  offscreenMemory: MemorySample | null
): {
  totalBytes: number | null;
  rendererBytes: number | null;
  swBytes: number | null;
} {
  // UI pages and offscreen pages in the same origin usually share the renderer V8 isolate.
  const rendererBytes =
    uiMemory && offscreenMemory
      ? Math.max(uiMemory.usedBytes, offscreenMemory.usedBytes)
      : (uiMemory?.usedBytes ?? offscreenMemory?.usedBytes ?? null);
  const swBytes = swMemory?.usedBytes ?? null;
  const totalBytes =
    rendererBytes === null && swBytes === null
      ? null
      : (rendererBytes ?? 0) + (swBytes ?? 0);
  return { totalBytes, rendererBytes, swBytes };
}
