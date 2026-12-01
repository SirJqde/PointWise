// ============================================================
// PointWise — Sandbox (isolated reasoning context)
// Receives scrubbed snapshots + apiKey via postMessage,
// calls Gemini AI, returns a Plan.
// ============================================================

import { buildAgentSystemPrompt } from "../lib/ai-planner.js";
import {
  DEFAULT_AI_MODEL,
  extractMessageText,
  parseJsonObject,
  postChatCompletion,
  type ChatCompletionResponse,
} from "../lib/gemini-client.js";
import type { ScrubbedSnapshot, Plan, Step } from "../lib/types.js";

window.addEventListener("message", async (event) => {
  if (event.data?.type !== "SNAPSHOT_READY") return;
  const snapshot: ScrubbedSnapshot = event.data.snapshot;
  const taskGoal: string = event.data.taskGoal ?? "";
  const apiKey: string = event.data.apiKey ?? "";

  try {
    const plan = await callGeminiFromSandbox(snapshot, taskGoal, apiKey);
    event.source?.postMessage(
      { type: "PLAN_READY", plan },
      { targetOrigin: "*" }
    );
  } catch (err) {
    console.error("[PointWise sandbox] Plan generation failed:", err);
    event.source?.postMessage(
      { type: "PLAN_ERROR", message: String(err) },
      { targetOrigin: "*" }
    );
  }
});

async function callGeminiFromSandbox(
  snapshot: ScrubbedSnapshot,
  taskGoal: string,
  apiKey: string
): Promise<Plan> {
  const prompt = `${buildAgentSystemPrompt(taskGoal, snapshot.url, true)}\n\nPage Elements:\n${JSON.stringify(snapshot.elements)}`;
  const res = await postChatCompletion({
    model: DEFAULT_AI_MODEL,
    payload: {
      messages: [{ role: "user", content: prompt }],
      max_tokens: 2048,
    },
    ...(apiKey ? { apiKeyOverride: apiKey } : {}),
  });

  if (!res.ok) throw new Error(`AI API error ${res.status}`);
  const json = (await res.json()) as ChatCompletionResponse;
  const raw = extractMessageText(json.choices?.[0]?.message) || "{}";
  const parsed = parseJsonObject<{ steps?: Step[] }>(raw);
  return { taskGoal, steps: parsed.steps ?? [] };
}
