// ============================================================
// PointWise — Gemini Proxy Client
// Routes Gemini generateContent calls through the deployed
// Cloudflare Worker proxy so no API key ships in the bundle.
// ============================================================

export const GEMINI_PROXY_URL = "https://pointwise-proxy.pointwise-api.workers.dev";

export interface GeminiRequestOptions {
  model: string;
  payload: Record<string, unknown>;
  apiKeyOverride?: string;
  signal?: AbortSignal;
}

/**
 * Calls Gemini `generateContent` via the PointWise backend proxy by default,
 * or directly against Google's API when an explicit `apiKeyOverride` is given.
 */
export async function postGeminiGenerateContent(
  options: GeminiRequestOptions
): Promise<Response> {
  const apiKey = options.apiKeyOverride?.trim();
  const signalInit = options.signal ? { signal: options.signal } : {};

  if (apiKey) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${options.model}:generateContent`;
    return fetch(`${endpoint}?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options.payload),
      ...signalInit,
    });
  }

  return fetch(GEMINI_PROXY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: options.model,
      payload: options.payload,
    }),
    ...signalInit,
  });
}
