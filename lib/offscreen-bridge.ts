// ============================================================
// PointWise — Offscreen Document Lifecycle & Messaging Bridge
// Ensures a single lazy MV3 offscreen document is created and
// shared between element ranking (ai-planner) and site embedding
// (site-recommender).
// ============================================================

import { recordSlmInference } from "./diagnostics.js";
import type { ExtMessage } from "./types.js";

const OFFSCREEN_URL = "offscreen.html";
let creatingOffscreen: Promise<void> | null = null;

export async function ensureOffscreenDocument(): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.offscreen) {
    throw new Error("Offscreen document API is unavailable.");
  }
  if (
    typeof chrome.offscreen.hasDocument === "function" &&
    (await chrome.offscreen.hasDocument())
  ) {
    return;
  }

  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = (async () => {
    try {
      await chrome.offscreen.createDocument({
        url: OFFSCREEN_URL,
        reasons: ["WORKERS" as chrome.offscreen.Reason],
        justification: "Run local ONNX embeddings and ranking completely offline.",
      });
    } catch (err) {
      if (!(err instanceof Error && /single offscreen/i.test(err.message))) {
        throw err;
      }
    } finally {
      creatingOffscreen = null;
    }
  })();

  await creatingOffscreen;
}

export async function sendToOffscreen<T>(message: ExtMessage): Promise<T> {
  await ensureOffscreenDocument();

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = (await chrome.runtime.sendMessage(message)) as
        | (T & { ok?: boolean; error?: string })
        | undefined;

      if (response?.ok) {
        return response;
      }
      throw new Error(
        response?.error || "Offscreen worker returned an empty or error response."
      );
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (
        /receiving end does not exist|could not establish connection/i.test(msg) &&
        attempt < 2
      ) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("Failed to reach offscreen worker.");
}

export async function embedTextsViaOffscreen(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const startedAt = Date.now();
  const res = await sendToOffscreen<{
    ok: true;
    embeddings: number[][];
    telemetry?: { durationMs?: number };
  }>({
    type: "EMBED_TEXTS",
    texts,
  });
  void recordSlmInference({
    kind: "embed",
    durationMs: res.telemetry?.durationMs ?? Date.now() - startedAt,
  });
  return res.embeddings;
}
