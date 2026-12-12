import { modelRequest } from "../config/tasks.mjs";

export class LmStudioClient {
  constructor({ baseUrl = "http://127.0.0.1:1234", model, timeoutMs = 90000, maxTokens = 768,
    fetchImpl = globalThis.fetch } = {}) {
    const url = new URL(baseUrl);
    if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("LM Studio URL must be a loopback HTTP origin");
    }
    for (const value of [timeoutMs, maxTokens]) {
      if (!Number.isSafeInteger(value) || value < 1) throw new Error("Invalid timeout or token budget");
    }
    Object.assign(this, { origin: url.origin, model, timeoutMs, maxTokens, fetchImpl });
  }

  async request(path, body) {
    const signal = AbortSignal.timeout(this.timeoutMs);
    try {
      const response = await this.fetchImpl(this.origin + path, {
        signal, redirect: "error",
        ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      });
      if (!response.ok) throw new Error("HTTP " + response.status + ": " + (await response.text()).slice(0, 500));
      return await response.json();
    } catch (error) {
      const detail = signal.aborted ? "timed out" : error.cause?.message || error.message;
      throw new Error("LM Studio " + path + ": " + detail, { cause: error });
    }
  }

  async discover() {
    if (this.model) return this.model;
    const data = (await this.request("/v1/models"))?.data;
    if (!Array.isArray(data)) throw new Error("Malformed LM Studio model list");
    const ids = data.map(entry => entry?.id).filter(id => typeof id === "string");
    const candidates = ids.filter(id => /gemma[-_. /]*4[-_. /]*e2b/i.test(id) && /(?:^|[-_. /])(?:it|instruct)(?:$|[-_. /:])/i.test(id));
    this.model = candidates.find(id => /qat/i.test(id) && !/:\d+$/.test(id)) || candidates[0];
    if (!this.model) throw new Error("No Gemma 4 E2B Instruct model found. Set PW_MODEL explicitly.");
    return this.model;
  }

  async infer(task, input, { structured = false } = {}) {
    const model = await this.discover();
    const { messages, schema } = modelRequest(task, input);
    const body = { model, messages, temperature: 0, seed: 42, max_tokens: this.maxTokens, stream: false };
    if (structured) body.response_format = { type: "json_schema", json_schema: { name: task, strict: true, schema } };
    const started = performance.now();
    const response = await this.request("/v1/chat/completions", body);
    const choice = response?.choices?.[0];
    const message = choice?.message;
    if (!message || (typeof message.content !== "string" && message.content !== null)) {
      throw new Error("Malformed LM Studio completion message");
    }
    return {
      model: response.model ?? model,
      content: message.content ?? "",
      reasoning: message.reasoning_content ?? message.reasoning ?? null,
      finishReason: choice.finish_reason ?? null,
      usage: response.usage ?? null,
      latencyMs: Math.round(performance.now() - started)
    };
  }
}
