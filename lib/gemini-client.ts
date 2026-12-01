// ============================================================
// PointWise — OpenRouter AI Proxy Client
// Routes Chat Completions calls through the deployed
// Cloudflare Worker proxy so no API key ships in the bundle.
// ============================================================

export const AI_PROXY_URL = "https://pointwise-proxy.pointwise-api.workers.dev";
export const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";
export const DEFAULT_AI_MODEL = "openrouter/free";

export interface ChatToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments?: string;
  };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null | { type?: string; text?: string }[];
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
}

export interface ChatCompletionResponse {
  choices?: {
    message?: ChatMessage;
  }[];
}

export interface ChatCompletionOptions {
  model: string;
  payload: Record<string, unknown>;
  proxyUrl?: string;
  signal?: AbortSignal;
}

/**
 * Calls the deployed PointWise proxy server so Gemini / OpenRouter API keys
 * live strictly on the proxy server and never on the extension client.
 */
export async function postChatCompletion(
  options: ChatCompletionOptions
): Promise<Response> {
  const targetProxy = options.proxyUrl?.trim() || AI_PROXY_URL;
  const signalInit = options.signal ? { signal: options.signal } : {};

  return fetch(targetProxy, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: options.model,
      payload: options.payload,
    }),
    ...signalInit,
  });
}

/** Extracts plain text from an OpenRouter/OpenAI assistant message. */
export function extractMessageText(message?: ChatMessage): string {
  if (!message || message.content == null) return "";
  if (typeof message.content === "string") return message.content.trim();
  return message.content
    .map((part) => part.text ?? "")
    .join("")
    .trim();
}

/** Strips optional markdown fences and extracts the outermost JSON object. */
export function parseJsonObject<T>(raw: string): T {
  const stripped = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  const firstBrace = stripped.indexOf("{");
  const lastBrace = stripped.lastIndexOf("}");
  const jsonSlice =
    firstBrace !== -1 && lastBrace > firstBrace
      ? stripped.slice(firstBrace, lastBrace + 1)
      : stripped;
  return JSON.parse(jsonSlice) as T;
}

export const DEFAULT_GEMINI_FALLBACK_MODEL = "google/gemini-2.5-flash";

export interface GeminiIndexedCandidate {
  elementIndex: number;
  tagName: string;
  role: string;
  inputType?: string;
  label: string;
  context?: string;
  inViewport: boolean;
  disabled: boolean;
  localScore: number;
}

export interface GeminiGroundedDecision {
  status: "selected" | "ambiguous" | "cannot_answer";
  elementIndex?: number;
  nextElementIndices?: number[];
  altElementIndex?: number;
  reason: string;
  clarifyingQuestion?: string;
}

export interface GeminiFallbackParams {
  model?: string;
  proxyUrl?: string;
  taskGoal: string;
  pageUrl: string;
  pageTitle: string;
  language: string;
  candidates: GeminiIndexedCandidate[];
  signal?: AbortSignal;
}

/**
 * Routes Gemini fallback strictly through the PointWise proxy server so the
 * Gemini API key is held and retrieved only by the proxy server.
 */
export async function requestGeminiGroundedDecision(
  params: GeminiFallbackParams
): Promise<GeminiGroundedDecision> {
  const model = (params.model || DEFAULT_GEMINI_FALLBACK_MODEL).trim();

  const systemInstruction = [
    "You are PointWise's strict DOM element selector fallback.",
    "You MUST ONLY return integer indices from the provided candidates array.",
    "NEVER invent CSS selectors, URLs, form values, or element indices outside the provided list.",
    "NEVER select a disabled element.",
    'Return strict JSON matching {"status":"selected"|"ambiguous"|"cannot_answer","elementIndex":number,"nextElementIndices"?:number[],"altElementIndex"?:number,"reason":string,"clarifyingQuestion"?:string}.',
    "When selecting a form sequence, put the first immediate action in elementIndex and optionally up to 2 grounded follow-up indices in nextElementIndices.",
    'If the page lacks any element matching the user task, respond with status="cannot_answer".',
    'If two candidates are genuinely equally plausible without user input, respond with status="ambiguous" and provide elementIndex, altElementIndex, and a short clarifyingQuestion.',
    `Respond in language "${params.language}" for reason/clarifyingQuestion.`,
  ].join(" ");

  const userPrompt = JSON.stringify({
    taskGoal: params.taskGoal,
    pageUrl: params.pageUrl,
    pageTitle: params.pageTitle,
    candidates: params.candidates,
  });

  const res = await postChatCompletion({
    model,
    ...(params.proxyUrl ? { proxyUrl: params.proxyUrl } : {}),
    payload: {
      messages: [
        { role: "system", content: systemInstruction },
        { role: "user", content: userPrompt },
      ],
      temperature: 0,
      max_tokens: 350,
      response_format: { type: "json_object" },
    },
    signal: params.signal ?? AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Proxy Gemini fallback returned status ${res.status}`);
  }

  const data = (await res.json()) as ChatCompletionResponse;
  const rawText = extractMessageText(data.choices?.[0]?.message);
  if (!rawText) {
    throw new Error("Proxy Gemini fallback returned empty content.");
  }

  return parseJsonObject<GeminiGroundedDecision>(rawText);
}
