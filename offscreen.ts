// ============================================================
// PointWise — MV3 Offscreen ONNX Element Ranker
// Loads the locally bundled quantized embedding model and linear
// ranker weights completely offline (WASM, single-threaded).
// ============================================================

import {
  AutoModelForSequenceClassification,
  AutoTokenizer,
  env,
  pipeline,
  type FeatureExtractionPipeline,
  type PreTrainedModel,
  type PreTrainedTokenizer,
} from "@huggingface/transformers";
import weightsJson from "./lib/ranker_weights.json";
import {
  buildCrossEncoderText,
  buildSemanticText,
  classifyAction,
  computeElementFeatures,
  computePageCosineStats,
  dotProduct,
  scoreCandidate,
  type RankerWeights,
} from "./lib/ranker-features.js";
import { readMemorySample, type OffscreenDiagnostics } from "./lib/diagnostics.js";
import type { ExtMessage, SnapshotElement, Step } from "./lib/types.js";

export interface RankedCandidate {
  index: number;
  element: SnapshotElement;
  score: number;
  action: Step["action"];
}

const WEIGHTS = weightsJson as RankerWeights;

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;
let crossEncoderPromise: Promise<{ tokenizer: PreTrainedTokenizer; model: PreTrainedModel }> | null = null;
let crossEncoderUnavailable = false;
let extractorLoaded = false;
let crossEncoderLoaded = false;
let offscreenInferenceCount = 0;
let offscreenTotalInferenceMs = 0;
let offscreenLastInferenceMs: number | null = null;

function configureOfflineRuntime(): void {
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = chrome.runtime.getURL("models/");
  env.useBrowserCache = false;
  env.useWasmCache = false;

  if (env.backends?.onnx?.wasm) {
    env.backends.onnx.wasm.numThreads = 1;
    env.backends.onnx.wasm.wasmPaths = {
      mjs: chrome.runtime.getURL("ort/ort-wasm-simd-threaded.asyncify.mjs"),
      wasm: chrome.runtime.getURL("ort/ort-wasm-simd-threaded.asyncify.wasm"),
    };
  }
}

async function getExtractor(): Promise<FeatureExtractionPipeline> {
  if (!extractorPromise) {
    configureOfflineRuntime();
    const loader = pipeline("feature-extraction", WEIGHTS.model_id, {
      device: "wasm",
      dtype: (WEIGHTS.dtype as "q8" | "fp32" | "fp16" | "q4" | undefined) ?? "q8",
      local_files_only: true,
    });
    extractorPromise = loader
      .then((ext) => {
        extractorLoaded = true;
        return ext;
      })
      .catch((err) => {
        extractorPromise = null;
        throw err;
      });
  }
  return extractorPromise;
}

async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const extractor = await getExtractor();
  const output = await extractor(texts, {
    pooling: WEIGHTS.pooling === "cls" ? "cls" : "mean",
    normalize: true,
  });

  const dims = output.dims;
  const hiddenSize = dims[dims.length - 1] ?? 0;
  const data = output.data as Float32Array;
  if (!hiddenSize || data.length < hiddenSize * texts.length) {
    throw new Error("Unexpected embedding tensor dimensions from local model.");
  }

  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i++) {
    const start = i * hiddenSize;
    vectors.push(Array.from(data.subarray(start, start + hiddenSize)));
  }
  return vectors;
}

async function getCrossEncoder(): Promise<{ tokenizer: PreTrainedTokenizer; model: PreTrainedModel } | null> {
  const crossId = WEIGHTS.cross_encoder_id;
  if (!crossId || crossEncoderUnavailable) return null;
  if (!crossEncoderPromise) {
    configureOfflineRuntime();
    crossEncoderPromise = Promise.all([
      AutoTokenizer.from_pretrained(crossId, { local_files_only: true }),
      AutoModelForSequenceClassification.from_pretrained(crossId, {
        device: "wasm",
        dtype: "q8",
        local_files_only: true,
      }),
    ])
      .then(([tokenizer, model]) => {
        crossEncoderLoaded = true;
        return { tokenizer, model };
      })
      .catch((err) => {
        crossEncoderUnavailable = true;
        crossEncoderPromise = null;
        console.warn("[PointWise Offscreen] Cross-encoder unavailable, using Stage-1 only:", err);
        throw err;
      });
  }
  try {
    return await crossEncoderPromise;
  } catch {
    return null;
  }
}

async function scoreCrossEncoder(taskGoal: string, passages: string[]): Promise<number[] | null> {
  if (passages.length === 0) return null;
  const loaded = await getCrossEncoder();
  if (!loaded) return null;
  const queries = new Array<string>(passages.length).fill(taskGoal);
  const inputs = loaded.tokenizer(queries, {
    text_pair: passages,
    padding: true,
    truncation: true,
  });
  const out = (await loaded.model(inputs)) as { logits?: { data?: Float32Array } };
  const data = out?.logits?.data;
  if (!data || data.length < passages.length) return null;
  const probs: number[] = [];
  for (let i = 0; i < passages.length; i++) {
    const logit = Math.max(-30, Math.min(30, data[i] ?? 0));
    probs.push(1 / (1 + Math.exp(-logit)));
  }
  return probs;
}

function recordOffscreenTiming(durationMs: number): number {
  const rounded = Math.max(0, Math.round(durationMs));
  offscreenInferenceCount += 1;
  offscreenTotalInferenceMs += rounded;
  offscreenLastInferenceMs = rounded;
  return rounded;
}

async function rankSnapshotElements(
  taskGoal: string,
  elements: SnapshotElement[]
): Promise<{
  ranked: RankedCandidate[];
  telemetry: { durationMs: number; crossEncoderUsed: boolean };
}> {
  if (elements.length === 0) {
    return { ranked: [], telemetry: { durationMs: 0, crossEncoderUsed: false } };
  }

  const startedAt = performance.now();
  const queryText = `${WEIGHTS.query_prefix ?? ""}${taskGoal}`;
  const rawSemanticTexts = elements.map((el) => buildSemanticText(el));
  const elementTexts = rawSemanticTexts.map(
    (txt) => `${WEIGHTS.passage_prefix ?? ""}${txt}`
  );
  const vectors = await embedTexts([queryText, ...elementTexts]);
  const queryVec = vectors[0];
  if (!queryVec) {
    throw new Error("Missing query embedding vector.");
  }

  const cosineSims = elements.map((_, index) => {
    const elemVec = vectors[index + 1] ?? [];
    return dotProduct(queryVec, elemVec);
  });
  const pageStats = computePageCosineStats(cosineSims);

  const scored: RankedCandidate[] = elements.map((element, index) => {
    const features = computeElementFeatures(
      element,
      taskGoal,
      cosineSims[index] ?? 0,
      pageStats
    );
    const score = scoreCandidate(features, WEIGHTS);
    return {
      index,
      element,
      score,
      action: classifyAction(element),
    };
  });

  scored.sort((a, b) => b.score - a.score);

  let crossEncoderUsed = false;
  const topK = Math.min(WEIGHTS.cross_encoder_top_k ?? 8, scored.length);
  const alpha = WEIGHTS.cross_encoder_alpha ?? 0.45;
  if (WEIGHTS.cross_encoder_id && topK > 0 && alpha > 0) {
    const topPassages = scored
      .slice(0, topK)
      .map((item) => buildCrossEncoderText(item.element));
    const crossProbs = await scoreCrossEncoder(taskGoal, topPassages);
    if (crossProbs) {
      crossEncoderUsed = true;
      for (let i = 0; i < scored.length; i++) {
        const candidate = scored[i];
        if (!candidate) continue;
        const cp = i < topK ? (crossProbs[i] ?? 0) : 0;
        candidate.score = (1 - alpha) * candidate.score + alpha * cp;
      }
      scored.sort((a, b) => b.score - a.score);
    }
  }

  const durationMs = recordOffscreenTiming(performance.now() - startedAt);
  return { ranked: scored, telemetry: { durationMs, crossEncoderUsed } };
}

chrome.runtime.onMessage.addListener((msg: ExtMessage, _sender, sendResponse) => {
  if (msg?.type === "GET_OFFSCREEN_DIAGNOSTICS") {
    const diag: OffscreenDiagnostics & { ok: true } = {
      ok: true,
      active: true,
      extractorLoaded,
      crossEncoderLoaded,
      inferenceCount: offscreenInferenceCount,
      avgInferenceMs:
        offscreenInferenceCount > 0
          ? Math.round(offscreenTotalInferenceMs / offscreenInferenceCount)
          : null,
      lastInferenceMs: offscreenLastInferenceMs,
      memory: readMemorySample(),
    };
    sendResponse(diag);
    return false;
  }

  if (msg?.type === "RANK_ELEMENTS") {
    rankSnapshotElements(msg.taskGoal, msg.elements)
      .then(({ ranked, telemetry }) => sendResponse({ ok: true, ranked, telemetry }))
      .catch((err) => {
        console.error("[PointWise Offscreen]", err);
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  }

  if (msg?.type === "EMBED_TEXTS") {
    const startedAt = performance.now();
    embedTexts(msg.texts)
      .then((embeddings) => {
        const durationMs = recordOffscreenTiming(performance.now() - startedAt);
        sendResponse({ ok: true, embeddings, telemetry: { durationMs } });
      })
      .catch((err) => {
        console.error("[PointWise Offscreen]", err);
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  }

  return false;
});
