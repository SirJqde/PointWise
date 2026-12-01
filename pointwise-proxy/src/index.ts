interface ProxyEnv extends Env {
  GEMINI_API_KEY: string;
  ALLOWED_EXTENSION_ORIGIN?: string;
}

const ALLOWED_MODELS = new Set(["gemini-2.5-flash", "gemini-2.0-flash"]);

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

    if (!env.GEMINI_API_KEY) {
      return new Response("Server misconfigured: missing GEMINI_API_KEY", { status: 500 });
    }

    let parsed: { model?: string; payload?: unknown };
    try {
      parsed = (await request.json()) as { model?: string; payload?: unknown };
    } catch {
      return new Response("Invalid JSON body", { status: 400 });
    }

    const { model = "gemini-2.5-flash", payload } = parsed;
    if (!ALLOWED_MODELS.has(model) || !payload) {
      return new Response("Bad Request", { status: 400 });
    }

    const upstream = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );

    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": origin || "*",
      },
    });
  },
} satisfies ExportedHandler<ProxyEnv>;
