interface ProxyEnv extends Env {
  OPENROUTER_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ALLOWED_EXTENSION_ORIGIN?: string;
}

const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const GEMINI_ENDPOINT_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const GEMINI_FALLBACK_CHAIN = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.1-flash-lite"];

const ALLOWED_MODELS = new Set([
  "openrouter/free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "qwen/qwen-2.5-72b-instruct:free",
  "mistralai/mistral-small-3.1-24b-instruct:free",
  "google/gemma-3-27b-it:free",
  "openai/gpt-4o-mini",
  "anthropic/claude-3.5-haiku",
  "google/gemini-2.5-flash",
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
]);

const GEMINI_ALIASES: Record<string, string> = {
  "gemini-2.5-flash": "gemini-3.5-flash-lite",
  "gemini-2.0-flash": "gemini-3.8-flash",
};

const TRANSIENT_STATUSES = new Set([502, 503, 504]);

interface SearchResultEntry {
  title: string;
  url: string;
  snippet: string;
}

function corsHeaders(corsOrigin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": corsOrigin || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function jsonResponse(body: unknown, status: number, corsOrigin: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders(corsOrigin),
    },
  });
}

function isGeminiModel(model: string): boolean {
  return model.startsWith("gemini-") || model.startsWith("google/gemini-");
}

function toGeminiNativeModel(model: string): string {
  const stripped = model.startsWith("google/") ? model.slice("google/".length) : model;
  return GEMINI_ALIASES[stripped] ?? stripped;
}

function buildGeminiBody(payload: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(payload.contents)) {
    return payload;
  }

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
    maxOutputTokens: Math.max(
      600,
      typeof payload.max_tokens === "number" ? payload.max_tokens : 600
    ),
  };
  const respFmt = payload.response_format as { type?: string } | undefined;
  if (respFmt?.type === "json_object") {
    generationConfig.responseMimeType = "application/json";
  }

  return {
    ...(systemParts.length > 0
      ? { systemInstruction: { parts: [{ text: systemParts.join("\n") }] } }
      : {}),
    contents,
    generationConfig,
  };
}

async function postToGeminiApi(
  nativeModel: string,
  bodyObj: Record<string, unknown>,
  geminiApiKey: string
): Promise<Response> {
  const url = `${GEMINI_ENDPOINT_BASE}/${encodeURIComponent(nativeModel)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
  const body = JSON.stringify(bodyObj);

  let upstream = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

  if (TRANSIENT_STATUSES.has(upstream.status)) {
    await upstream.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 400));
    upstream = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  }

  return upstream;
}

async function callGeminiWithFallback(
  requestedModel: string,
  bodyObj: Record<string, unknown>,
  geminiApiKey: string
): Promise<Response> {
  const primary = toGeminiNativeModel(requestedModel);
  const candidates = [primary, ...GEMINI_FALLBACK_CHAIN.filter((m) => m !== primary)];

  let lastResponse: Response | null = null;
  for (const candidate of candidates) {
    const res = await postToGeminiApi(candidate, bodyObj, geminiApiKey);
    if (res.ok) return res;
    if (res.status !== 404 && res.status !== 400 && res.status !== 503 && res.status !== 429) {
      return res;
    }
    await res.body?.cancel();
    lastResponse = res;
  }

  return (
    lastResponse ??
    new Response(JSON.stringify({ error: { message: "No Gemini model available" } }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    })
  );
}

function parseJsonResults(rawText: string): SearchResultEntry[] {
  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  const firstBrace = stripped.indexOf("{");
  const lastBrace = stripped.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return [];

  try {
    const parsed = JSON.parse(stripped.slice(firstBrace, lastBrace + 1)) as {
      results?: { title?: string; url?: string; snippet?: string }[];
    };
    const out: SearchResultEntry[] = [];
    for (const r of parsed.results ?? []) {
      const url = typeof r.url === "string" ? r.url.trim() : "";
      if (!/^https?:\/\/[^/\s]+\.[^/\s]+/i.test(url)) continue;
      out.push({
        title: (typeof r.title === "string" && r.title.trim()) || new URL(url).hostname,
        url,
        snippet: (typeof r.snippet === "string" && r.snippet.trim()) || "",
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function resolveRedirectUrl(rawUrl: string): Promise<string> {
  if (!rawUrl.includes("vertexaisearch.cloud.google.com/grounding-api-redirect")) {
    return rawUrl;
  }
  try {
    const res = await fetch(rawUrl, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(2500),
    });
    const loc = res.headers.get("Location");
    await res.body?.cancel();
    if (loc && /^https?:\/\//i.test(loc)) return loc;
  } catch {
    // Keep original URI if HEAD fails
  }
  return rawUrl;
}

async function searchViaWikipediaOpenSearch(
  query: string,
  maxResults: number
): Promise<SearchResultEntry[]> {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=${maxResults}&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const data = (await res.json()) as [string, string[], string[], string[]];
    const titles = Array.isArray(data[1]) ? data[1] : [];
    const urls = Array.isArray(data[3]) ? data[3] : [];
    const out: SearchResultEntry[] = [];
    for (let i = 0; i < Math.min(titles.length, urls.length); i++) {
      if (urls[i]) {
        out.push({
          title: titles[i] || urls[i],
          url: urls[i],
          snippet: `Wikipedia reference for ${titles[i] || query}`,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function searchViaWikidataOfficialSites(
  query: string,
  maxResults: number
): Promise<SearchResultEntry[]> {
  try {
    const cleanTerms = query
      .toLowerCase()
      .replace(/[^\w\s-]/g, " ")
      .split(/\s+/)
      .filter(
        (w) =>
          w.length >= 2 &&
          !["apply", "file", "book", "check", "for", "the", "and", "online", "official", "website", "portal", "in", "to", "my"].includes(w)
      )
      .slice(0, 4)
      .join(" ");
    const term = cleanTerms || query;
    const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(term)}&language=en&limit=${maxResults}&format=json`;
    const searchRes = await fetch(searchUrl, {
      headers: { "User-Agent": "PointWiseProxy/1.0" },
      signal: AbortSignal.timeout(4000),
    });
    if (!searchRes.ok) return [];
    const searchData = (await searchRes.json()) as {
      search?: { id?: string; label?: string; description?: string }[];
    };
    const items = (searchData.search ?? []).filter((x) => Boolean(x.id));
    if (items.length === 0) return [];

    const ids = items.map((x) => x.id!).join("|");
    const entityUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(ids)}&props=claims&format=json`;
    const entityRes = await fetch(entityUrl, {
      headers: { "User-Agent": "PointWiseProxy/1.0" },
      signal: AbortSignal.timeout(4000),
    });
    if (!entityRes.ok) return [];
    const entityData = (await entityRes.json()) as {
      entities?: Record<
        string,
        { claims?: { P856?: { mainsnak?: { datavalue?: { value?: string } } }[] } }
      >;
    };

    const out: SearchResultEntry[] = [];
    for (const item of items) {
      const p856 = entityData.entities?.[item.id!]?.claims?.P856;
      const officialUrl = p856?.[0]?.mainsnak?.datavalue?.value?.trim();
      if (officialUrl && /^https?:\/\/[^/\s]+\.[^/\s]+/i.test(officialUrl)) {
        out.push({
          title: item.label || new URL(officialUrl).hostname,
          url: officialUrl,
          snippet: item.description || "Verified official website via Wikidata",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function handleSearchRequest(
  query: string,
  maxResults: number,
  env: ProxyEnv,
  corsOrigin: string
): Promise<Response> {
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    return jsonResponse({ ok: false, error: "Query is required", results: [] }, 400, corsOrigin);
  }

  const results: SearchResultEntry[] = [];
  const seenHosts = new Set<string>();
  let source = "wikidata";

  const pushUnique = (item: SearchResultEntry) => {
    try {
      const parsed = new URL(item.url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
      if (parsed.hostname.includes("vertexaisearch.cloud.google.com")) return;
      const key = `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname.replace(/\/$/, "")}`;
      if (seenHosts.has(key)) return;
      seenHosts.add(key);
      results.push(item);
    } catch {
      // Ignore malformed URLs
    }
  };

  if (env.GEMINI_API_KEY) {
    const prompt = [
      `Find the ${maxResults} best official, real, active HTTPS websites for this user goal: "${cleanQuery}".`,
      "Prioritize official government portals (.gov, .gov.in, .gov.uk, .nic.in), primary brand domains, and direct official service pages.",
      'Return strict JSON only: {"results":[{"title":"Site Name","url":"https://...","snippet":"Why this official site fits"}]}',
    ].join(" ");

    let upstream = await callGeminiWithFallback(
      DEFAULT_MODEL,
      {
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 700 },
      },
      env.GEMINI_API_KEY
    );

    let usedTools = true;
    if (!upstream.ok) {
      await upstream.body?.cancel();
      usedTools = false;
      upstream = await callGeminiWithFallback(
        DEFAULT_MODEL,
        {
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 700,
            responseMimeType: "application/json",
          },
        },
        env.GEMINI_API_KEY
      );
    }

    if (upstream.ok) {
      source = usedTools ? "gemini_google_search" : "gemini_web_resolver";
      const data = (await upstream.json()) as {
        candidates?: {
          content?: { parts?: { text?: string }[] };
          groundingMetadata?: {
            groundingChunks?: { web?: { uri?: string; title?: string } }[];
          };
        }[];
      };
      const candidate = data.candidates?.[0];
      const text = candidate?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      for (const parsedItem of parseJsonResults(text)) {
        pushUnique(parsedItem);
      }

      const chunks = candidate?.groundingMetadata?.groundingChunks ?? [];
      const resolvedChunks = await Promise.all(
        chunks.slice(0, maxResults).map(async (chunk) => {
          const uri = chunk.web?.uri;
          if (!uri) return null;
          const resolved = await resolveRedirectUrl(uri);
          return {
            title: chunk.web?.title || resolved,
            url: resolved,
            snippet: "Verified via Google Search grounding",
          };
        })
      );
      for (const rc of resolvedChunks) {
        if (rc) pushUnique(rc);
      }
    }
  }

  if (results.length < 2) {
    const wd = await searchViaWikidataOfficialSites(cleanQuery, maxResults);
    for (const item of wd) pushUnique(item);
  }

  if (results.length === 0) {
    source = "wikipedia";
    const wiki = await searchViaWikipediaOpenSearch(cleanQuery, maxResults);
    for (const w of wiki) pushUnique(w);
  }

  return jsonResponse(
    {
      ok: true,
      query: cleanQuery,
      source,
      results: results.slice(0, maxResults),
    },
    200,
    corsOrigin
  );
}

export default {
  async fetch(request: Request, env: ProxyEnv): Promise<Response> {
    const origin = request.headers.get("Origin") ?? "";
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders(origin) });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse(
        {
          ok: true,
          status: "healthy",
          searchReady: Boolean(env.GEMINI_API_KEY),
        },
        200,
        origin
      );
    }

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405, headers: corsHeaders(origin) });
    }

    if (env.ALLOWED_EXTENSION_ORIGIN && origin !== env.ALLOWED_EXTENSION_ORIGIN) {
      return new Response("Forbidden", { status: 403, headers: corsHeaders(origin) });
    }

    let parsed: {
      action?: string;
      query?: string;
      max_results?: number;
      model?: string;
      payload?: Record<string, unknown>;
    };
    try {
      parsed = (await request.json()) as typeof parsed;
    } catch {
      return new Response("Invalid JSON body", { status: 400, headers: corsHeaders(origin) });
    }

    if (url.pathname === "/search" || parsed.action === "search") {
      const limit = Math.max(1, Math.min(8, Number(parsed.max_results) || 6));
      return handleSearchRequest(String(parsed.query ?? ""), limit, env, origin);
    }

    if (!env.OPENROUTER_API_KEY && !env.GEMINI_API_KEY) {
      return new Response("Server misconfigured: missing proxy API key", { status: 500 });
    }

    const model = parsed.model ?? DEFAULT_MODEL;
    if (!ALLOWED_MODELS.has(model)) {
      return new Response(`Model not allowed: ${model}`, { status: 400, headers: corsHeaders(origin) });
    }
    if (!parsed.payload || typeof parsed.payload !== "object") {
      return new Response("Missing payload", { status: 400, headers: corsHeaders(origin) });
    }

    if (isGeminiModel(model) && env.GEMINI_API_KEY) {
      const isNative = Array.isArray(parsed.payload.contents);
      const upstream = await callGeminiWithFallback(
        model,
        buildGeminiBody(parsed.payload),
        env.GEMINI_API_KEY
      );

      if (!upstream.ok || isNative) {
        return new Response(upstream.body, {
          status: upstream.status,
          headers: {
            "Content-Type": "application/json",
            ...corsHeaders(origin),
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

      return jsonResponse({ choices: [{ message: { role: "assistant", content } }] }, 200, origin);
    }

    if (!env.OPENROUTER_API_KEY) {
      return new Response("Server misconfigured: missing OPENROUTER_API_KEY", {
        status: 500,
        headers: corsHeaders(origin),
      });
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
        ...corsHeaders(origin),
      },
    });
  },
} satisfies ExportedHandler<ProxyEnv>;
