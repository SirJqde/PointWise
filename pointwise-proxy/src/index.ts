interface ProxyEnv extends Env {
  OPENROUTER_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ALLOWED_EXTENSION_ORIGIN?: string;
}

const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const GEMINI_ENDPOINT_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_MODEL = "openrouter/free";
const ALLOWED_MODELS = new Set([
  "openrouter/free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "qwen/qwen-2.5-72b-instruct:free",
  "mistralai/mistral-small-3.1-24b-instruct:free",
  "google/gemma-3-27b-it:free",
  "openai/gpt-4o-mini",
  "google/gemini-2.5-flash",
  "gemini-2.5-flash",
  "anthropic/claude-3.5-haiku",
]);
const TRANSIENT_STATUSES = new Set([502, 503, 504]);

function isGeminiModel(model: string): boolean {
  return model === "gemini-2.5-flash" || model === "google/gemini-2.5-flash";
}

function toGeminiNativeModel(model: string): string {
  return model.startsWith("google/") ? model.slice("google/".length) : model;
}

async function forwardDirectGemini(
  model: string,
  payload: Record<string, unknown>,
  geminiApiKey: string,
  corsOrigin: string
): Promise<Response> {
  const rawMessages = Array.isArray(payload.messages)
    ? (payload.messages as { role?: string; content?: string }[])
    : [];
  const systemParts: string[] = [];
  const contents: { role: string; parts: { text: string }[] }[] = [];

  for (const m of rawMessages) {
    const text = typeof m.content === "string" ? m.content : "";
    if (!text) continue;
    if (m.role === "system") {
      systemParts.push(text);
    } else {
      contents.push({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text }],
      });
    }
  }

  const generationConfig: Record<string, unknown> = {
    temperature: typeof payload.temperature === "number" ? payload.temperature : 0,
    maxOutputTokens: typeof payload.max_tokens === "number" ? payload.max_tokens : 400,
  };
  const respFmt = payload.response_format as { type?: string } | undefined;
  if (respFmt?.type === "json_object") {
    generationConfig.responseMimeType = "application/json";
  }

  const nativeUrl = `${GEMINI_ENDPOINT_BASE}/${encodeURIComponent(toGeminiNativeModel(model))}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
  const body = JSON.stringify({
    ...(systemParts.length > 0
      ? { systemInstruction: { parts: [{ text: systemParts.join("\n") }] } }
      : {}),
    contents,
    generationConfig,
  });

  let upstream = await fetch(nativeUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  if (TRANSIENT_STATUSES.has(upstream.status)) {
    await upstream.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 500));
    upstream = await fetch(nativeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  }

  if (!upstream.ok) {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": corsOrigin || "*",
      },
    });
  }

  const data = (await upstream.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const content =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("")
      .trim() ?? "";

  return new Response(
    JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": corsOrigin || "*",
      },
    }
  );
}

export default {
  async fetch(request: Request, env: ProxyEnv): Promise<Response> {
    const origin = request.headers.get("Origin") ?? "";

    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": origin || "*",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    if (env.ALLOWED_EXTENSION_ORIGIN && origin !== env.ALLOWED_EXTENSION_ORIGIN) {
      return new Response("Forbidden", { status: 403 });
    }

    if (!env.OPENROUTER_API_KEY && !env.GEMINI_API_KEY) {
      return new Response("Server misconfigured: missing proxy API key", { status: 500 });
    }

    let parsed: { model?: string; payload?: Record<string, unknown> };
    try {
      parsed = (await request.json()) as { model?: string; payload?: Record<string, unknown> };
    } catch {
      return new Response("Invalid JSON body", { status: 400 });
    }

    const model = parsed.model ?? DEFAULT_MODEL;
    if (!ALLOWED_MODELS.has(model)) {
      return new Response(`Model not allowed: ${model}`, { status: 400 });
    }
    if (!parsed.payload || typeof parsed.payload !== "object") {
      return new Response("Missing payload", { status: 400 });
    }

    if (isGeminiModel(model) && env.GEMINI_API_KEY) {
      return forwardDirectGemini(model, parsed.payload, env.GEMINI_API_KEY, origin);
    }
    if (!env.OPENROUTER_API_KEY) {
      return new Response("Server misconfigured: missing OPENROUTER_API_KEY", { status: 500 });
    }

    const upstreamHeaders = {
      Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://pointwise-proxy.pointwise-api.workers.dev",
      "X-Title": "PointWise",
    };
    const bodyText = JSON.stringify({ ...parsed.payload, model });

    let upstream = await fetch(OPENROUTER_ENDPOINT, {
      method: "POST",
      headers: upstreamHeaders,
      body: bodyText,
    });

    if (TRANSIENT_STATUSES.has(upstream.status)) {
      await upstream.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 500));
      upstream = await fetch(OPENROUTER_ENDPOINT, {
        method: "POST",
        headers: upstreamHeaders,
        body: bodyText,
      });
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": origin || "*",
      },
    });
  },
} satisfies ExportedHandler<ProxyEnv>;
