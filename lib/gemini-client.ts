// ============================================================
// PointFlow — Cloudflare Proxy AI Client
// Routes Chat Completions & Web Search calls through the hidden
// Cloudflare Worker proxy so no API key or internal endpoint ships
// in the visible UI.
// ============================================================

import { trackedFetch } from "./diagnostics.js";
import type { PointFlowAnalysisResult, PointFlowPageContext } from "./types.js";

const PROXY_ENDPOINT_B64 =
  "aHR0cHM6Ly9wb2ludHdpc2UtcHJveHkucG9pbnR3aXNlLWFwaS53b3JrZXJzLmRldg==";

export function getInternalProxyUrl(): string {
  try {
    return atob(PROXY_ENDPOINT_B64);
  } catch {
    return "";
  }
}

export const AI_PROXY_URL = getInternalProxyUrl();
export const DEFAULT_AI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_GEMINI_FALLBACK_MODEL = "gemini-3.5-flash-lite";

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
  const targetProxy = options.proxyUrl?.trim() || getInternalProxyUrl();
  const signalInit = options.signal ? { signal: options.signal } : {};

  return trackedFetch("gemini", targetProxy, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: options.model,
      payload: options.payload,
    }),
    ...signalInit,
  });
}

export interface ProxySearchCandidate {
  title: string;
  url: string;
  snippet: string;
}

/**
 * Calls the hidden proxy Web Search endpoint (Gemini Web Resolver / Google Grounding
 * + Wikidata/Wikipedia fallback) without exposing any API key or proxy URL in the UI.
 */
export async function postProxyWebSearch(
  query: string,
  maxResults = 6,
  signal?: AbortSignal
): Promise<ProxySearchCandidate[]> {
  const baseUrl = getInternalProxyUrl();
  if (!baseUrl || !query.trim()) return [];

  try {
    const res = await trackedFetch("search", `${baseUrl.replace(/\/$/, "")}/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: query.trim(), max_results: maxResults }),
      signal: signal ?? AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      ok?: boolean;
      results?: { title?: string; url?: string; snippet?: string }[];
    };
    return (data.results ?? [])
      .filter((r) => typeof r.url === "string" && /^https?:\/\//i.test(r.url))
      .map((r) => ({
        title: (r.title ?? "").trim() || r.url!,
        url: r.url!.trim(),
        snippet: (r.snippet ?? "").trim(),
      }));
  } catch {
    return [];
  }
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

export interface ProxyIndexedCandidate {
  elementIndex: number;
  tag: string;
  type: string;
  label: string;
  context?: string;
  inViewport: boolean;
  disabled: boolean;
  localScore: number;
}

export interface ProxyNavigationParams {
  model?: string;
  proxyUrl?: string;
  goal: string;
  pageContext: PointFlowPageContext | null;
  candidates: ProxyIndexedCandidate[];
  navigationHistory?: { text?: string; url?: string }[];
  signal?: AbortSignal;
}

interface RawProxyDecision {
  type?: string;
  result?: {
    elementIndex?: number;
    instruction?: string;
    reason?: string;
    confidence?: number;
    message?: string;
    choices?: {
      elementIndex?: number;
      title?: string;
      description?: string;
      confidence?: number;
    }[];
  };
}

/**
 * Calls the proxy server with grounded DOM candidates and returns a
 * PointFlow-compatible navigation decision (`single` | `multiple` | `completed` | `none`).
 */
export async function requestProxyNavigationDecision(
  params: ProxyNavigationParams
): Promise<PointFlowAnalysisResult> {
  const model = (params.model || DEFAULT_GEMINI_FALLBACK_MODEL).trim();

  const systemInstruction = [
    "You are PointFlow's strict webpage navigation assistant.",
    "Given the user's goal, page context, and indexed interactive DOM candidates, choose the best next action.",
    "You MUST ONLY return integer elementIndex values present in the provided candidates array.",
    "NEVER select a disabled candidate or invent indices.",
    "Return strict JSON matching one of:",
    '1) {"type":"single","result":{"elementIndex":number,"instruction":string,"reason":string,"confidence":number}}',
    '2) {"type":"multiple","result":{"choices":[{"elementIndex":number,"title":string,"description":string,"confidence":number}],"instruction":string}}',
    '3) {"type":"completed","result":{"message":string}} (only if navigationHistory + pageContext clearly show the goal is already completed)',
    '4) {"type":"none","result":{"message":string}} (if no candidate matches the goal)',
    "Confidence must be between 0.0 and 1.0.",
  ].join(" ");

  const userPrompt = JSON.stringify({
    goal: params.goal,
    pageContext: {
      title: params.pageContext?.title ?? "",
      url: params.pageContext?.url ?? "",
      h1: params.pageContext?.h1 ?? "",
      description: params.pageContext?.description ?? "",
    },
    recentSteps: (params.navigationHistory ?? []).slice(-5),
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
      max_tokens: 450,
      response_format: { type: "json_object" },
    },
    signal: params.signal ?? AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    throw new Error(`Proxy server returned HTTP ${res.status}`);
  }

  const data = (await res.json()) as ChatCompletionResponse;
  const rawText = extractMessageText(data.choices?.[0]?.message);
  if (!rawText) {
    throw new Error("Proxy server returned empty content.");
  }

  const parsed = parseJsonObject<RawProxyDecision>(rawText);
  const candidateMap = new Map(params.candidates.map((c) => [c.elementIndex, c]));
  const r = parsed?.result ?? {};

  if (parsed?.type === "completed") {
    return {
      type: "completed",
      plannerSource: "proxy",
      result: {
        message: typeof r.message === "string" && r.message.trim()
          ? r.message.trim()
          : "Goal appears to be complete on this page.",
      },
    };
  }

  if (parsed?.type === "single" && Number.isInteger(r.elementIndex)) {
    const cand = candidateMap.get(r.elementIndex!);
    if (cand && !cand.disabled) {
      const conf =
        typeof r.confidence === "number" && Number.isFinite(r.confidence)
          ? Math.max(0.1, Math.min(0.99, Number(r.confidence.toFixed(2))))
          : 0.78;
      return {
        type: "single",
        plannerSource: "proxy",
        result: {
          elementIndex: cand.elementIndex,
          instruction:
            typeof r.instruction === "string" && r.instruction.trim()
              ? r.instruction.trim()
              : `Click "${cand.label}" to continue.`,
          reason: typeof r.reason === "string" ? r.reason.trim() : "",
          confidence: conf,
          autoClick: conf > 0.7,
        },
      };
    }
  }

  if (parsed?.type === "multiple" && Array.isArray(r.choices)) {
    const validChoices = r.choices
      .filter(
        (c) =>
          Number.isInteger(c?.elementIndex) &&
          candidateMap.has(c.elementIndex!) &&
          !candidateMap.get(c.elementIndex!)!.disabled
      )
      .slice(0, 4)
      .map((c) => {
        const cand = candidateMap.get(c.elementIndex!)!;
        const conf =
          typeof c.confidence === "number" && Number.isFinite(c.confidence)
            ? Math.max(0.1, Math.min(0.99, Number(c.confidence.toFixed(2))))
            : 0.6;
        return {
          elementIndex: cand.elementIndex,
          title:
            typeof c.title === "string" && c.title.trim()
              ? c.title.trim()
              : cand.label,
          ...(typeof c.description === "string" && c.description.trim()
            ? { description: c.description.trim() }
            : cand.context
              ? { description: cand.context }
              : {}),
          confidence: conf,
        };
      });

    if (validChoices.length > 0) {
      return {
        type: "multiple",
        plannerSource: "proxy",
        result: {
          choices: validChoices,
          instruction:
            typeof r.instruction === "string" && r.instruction.trim()
              ? r.instruction.trim()
              : "Multiple matching options found — select one on the page.",
        },
      };
    }
  }

  return {
    type: "none",
    plannerSource: "proxy",
    result: {
      message:
        typeof r.message === "string" && r.message.trim()
          ? r.message.trim()
          : "No matching interactive element found for your goal on this page.",
    },
  };
}
