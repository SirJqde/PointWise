import { LocalInferenceError, validateHostConfig } from "./lm-studio-config.js";
import { buildGemmaMessages, LM_SCHEMAS } from "./lm-studio-prompts.js";

const SERVER_UNAVAILABLE = "The local AI server is unavailable. Start LM Studio, load Gemma 4 E4B, and start the local server. Then retry.";
const MODEL_UNAVAILABLE = "Load Gemma 4 E4B in LM Studio and check its model identifier in PointWise Settings.";
const TIMEOUT = "Local inference timed out. Check LM Studio and retry.";
const MAX_PROMPT_BYTES = 256 * 1024;

function deadlineSignal(deadline, signal) {
  return AbortSignal.any([AbortSignal.timeout(Math.max(1, deadline - Date.now())), ...(signal ? [signal] : [])]);
}

function isGemmaE4B(id) {
  return /(?:^|[^a-z\d])gemma[\s._-]*4[\s._-]*e4b(?:[^a-z\d]|$)/i.test(id);
}

function httpError(response, detail, checkingModels) {
  const status = response.status;
  if (status === 401 || status === 403) {
    return new LocalInferenceError("AUTH", "LM Studio rejected the API token. Check the token in PointWise Settings.");
  }
  if (/context.length|context.window|context overflow|too many tokens|exceeds.*context|prompt is too long|n_ctx/i.test(detail) || status === 413) {
    return new LocalInferenceError("CONTEXT", "The complete request exceeds the loaded model’s context. Increase the context in LM Studio and PointWise Settings, then retry.");
  }
  if (/out of memory|insufficient memory|failed to allocate|cuda.*memory|gpu.*memory/i.test(detail)) {
    return new LocalInferenceError("RESOURCES", "Gemma ran out of memory. Free local GPU or system memory before retrying.");
  }
  if (!checkingModels && /model.*(?:not found|not loaded|loading|does not exist)|no model/i.test(detail)) {
    return new LocalInferenceError("MODEL", MODEL_UNAVAILABLE);
  }
  if (status === 400 && /(?:response_format|json.schema|structured output|grammar)/i.test(detail) &&
      /(?:unsupported|not supported|not implemented|not available|unknown|unrecognized)/i.test(detail)) {
    return new LocalInferenceError("FORMAT_UNSUPPORTED", "This LM Studio model does not support the requested response format.");
  }
  if (status === 400 && /reasoning_effort/i.test(detail)) {
    return new LocalInferenceError("REASONING_UNSUPPORTED", "This LM Studio version cannot disable Gemma reasoning per request.");
  }
  if (status === 404 && !checkingModels) {
    return new LocalInferenceError("MODEL", MODEL_UNAVAILABLE);
  }
  if (status === 408 || status === 429 || status >= 500) {
    const retryAfter = response.headers.get("retry-after");
    const seconds = Number(retryAfter);
    const retryAfterMs = !retryAfter ? 0 : Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
    return new LocalInferenceError("SERVER", status === 429 ? "LM Studio is busy. Wait a moment and retry." : SERVER_UNAVAILABLE,
      { transient: true, retryAfterMs: Math.max(0, retryAfterMs || 0) });
  }
  return new LocalInferenceError("HTTP", "LM Studio rejected the request. Check the local server URL and model settings.");
}

async function pause(ms, signal) {
  signal.throwIfAborted();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

export class LmStudioTransport {
  constructor(config, { fetchImpl = globalThis.fetch.bind(globalThis) } = {}) {
    this.config = validateHostConfig(config);
    this.fetch = fetchImpl;
    this.health = null;
    this.failures = 0;
    this.unavailableUntil = 0;
    this.busy = false;
    this.structuredOutput = true;
    this.reasoningControl = true;
  }

  async request(path, body, signal) {
    try {
      signal.throwIfAborted();
      const base = path.startsWith("/api/") ? new URL(this.config.baseUrl).origin : this.config.baseUrl;
      const response = await this.fetch(`${base}${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {})
        },
        body: body ? JSON.stringify(body) : undefined,
        signal,
        redirect: "error",
        cache: "no-store",
        credentials: "omit"
      });
      const json = /(?:application\/json|\+json)\b/i.test(response.headers.get("content-type") || "");
      let payload;
      if (json) {
        try {
          payload = await response.json();
        } catch (error) {
          if (signal.aborted) throw error;
        }
      }
      if (!response.ok) {
        const detail = payload?.error?.message ?? payload?.message ?? payload?.error ?? "";
        throw httpError(response, String(detail).slice(0, 1500), !body);
      }
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new LocalInferenceError("PROTOCOL", "LM Studio returned an empty or malformed API response.");
      }
      return payload;
    } catch (error) {
      if (signal.aborted) {
        const timeout = signal.reason?.name === "TimeoutError";
        throw new LocalInferenceError(timeout ? "TIMEOUT" : "CANCELLED",
          timeout ? TIMEOUT : "Local inference was cancelled.", { transient: timeout && !body });
      }
      if (error instanceof LocalInferenceError) throw error;
      throw new LocalInferenceError("CONNECTION", SERVER_UNAVAILABLE, { transient: true });
    }
  }

  async discover(deadline, signal) {
    if (this.health?.expires > Date.now()) return this.health;
    const healthSignal = deadlineSignal(Math.min(deadline, Date.now() + this.config.healthTimeoutMs), signal);
    const payload = await this.request("/models", null, healthSignal);
    if (!Array.isArray(payload.data) || payload.data.some((model) => typeof model?.id !== "string")) {
      throw new LocalInferenceError("PROTOCOL", "LM Studio returned an invalid model list.");
    }
    const { modelId } = this.config;
    let metadata = null;
    try {
      const native = await this.request("/api/v1/models", null, healthSignal);
      if (Array.isArray(native.models)) metadata = native.models;
    } catch {
      // The native metadata endpoint is optional on OpenAI-compatible versions.
    }
    signal.throwIfAborted();
    const available = payload.data.flatMap(({ id }) => {
      const entry = metadata?.find(({ key, loaded_instances }) => (
        key === id || loaded_instances?.some?.((instance) => instance.id === id)
      ));
      if (!isGemmaE4B(entry?.key ?? id)) return [];
      const instance = entry?.loaded_instances?.find?.((item) => item.id === id);
      return [{
        id,
        knownUnloaded: Array.isArray(entry?.loaded_instances) && !instance,
        contextTokens: instance?.config?.context_length
      }];
    });
    const matching = available.filter(({ knownUnloaded }) => !knownUnloaded);
    const model = modelId ? matching.find(({ id }) => id === modelId) : matching.length === 1 ? matching[0] : null;
    if (!model) {
      throw new LocalInferenceError("MODEL", !modelId && matching.length > 1
        ? "Several Gemma 4 E4B models are available. Enter the exact model identifier in PointWise Settings."
        : MODEL_UNAVAILABLE);
    }
    this.health = { id: model.id, contextTokens: model.contextTokens, expires: Date.now() + 30000 };
    return this.health;
  }

  async generate({ task, prompt, deadline, signal, feedbackFor }) {
    if (!Object.hasOwn(LM_SCHEMAS, task) || typeof prompt !== "string" || !prompt.trim() ||
        !Number.isFinite(deadline)) {
      throw new LocalInferenceError("REQUEST", "PointWise supplied an invalid inference request.");
    }
    if (this.busy) throw new LocalInferenceError("BUSY", "Local AI is already processing a request. Wait for it to finish, then retry.");
    if (Date.now() < this.unavailableUntil) {
      throw new LocalInferenceError("COOLDOWN", "LM Studio is temporarily unavailable. Check the local server and retry in a moment.");
    }
    const config = this.config;
    deadline = Math.min(deadline, Date.now() + config.timeoutMs);
    if (deadline <= Date.now()) throw new LocalInferenceError("TIMEOUT", TIMEOUT);
    const totalSignal = deadlineSignal(deadline, signal);
    let retries = config.retries;
    let feedback = "";
    this.busy = true;
    try {
      while (true) {
        try {
          const messages = buildGemmaMessages(task, prompt, feedback);
          const bytes = new TextEncoder().encode(messages.map(({ content }) => content).join("\n")).length;
          const model = await this.discover(deadline, totalSignal);
          const contextTokens = Math.min(config.contextTokens, Number.isInteger(model.contextTokens)
            ? model.contextTokens : config.contextTokens);
          // LM Studio enforces the tokenizer's exact limit. Keep a separate
          // bounded input guard without clipping any part of the page snapshot.
          if (bytes > MAX_PROMPT_BYTES || bytes > (contextTokens - config.maxTokens - 64) * 6) {
            throw new LocalInferenceError("CONTEXT", "This request exceeds the configured context budget. Increase the context in LM Studio and PointWise Settings, then retry.");
          }
          const body = {
            model: model.id, messages, stream: false, temperature: 0.1, top_p: 0.9, max_tokens: config.maxTokens,
            // The OpenAI-compatible endpoint uses "none" for Gemma's
            // reasoning toggle. Template kwargs alone leave thinking on.
            ...(this.reasoningControl ? { reasoning_effort: "none" } : {})
          };
          if (this.structuredOutput) {
            body.response_format = { type: "json_schema", json_schema: { name: task, strict: true, schema: LM_SCHEMAS[task] } };
          }
          const reply = await this.request("/chat/completions", body, totalSignal);
          const choice = Array.isArray(reply.choices) && reply.choices[0];
          if (choice?.finish_reason === "length") {
            throw new LocalInferenceError("TRUNCATED", "Gemma’s response exceeded its output limit. Increase the output limit in Settings and retry.");
          }
          if (choice?.finish_reason !== "stop" || choice.message?.role !== "assistant" ||
              typeof choice.message?.content !== "string" || !choice.message.content.trim()) {
            throw new LocalInferenceError("PROTOCOL", "LM Studio returned an empty or incomplete model response.");
          }
          const issue = await feedbackFor(choice.message.content);
          if (issue) {
            if (feedback) throw new LocalInferenceError("INVALID_OUTPUT", "Gemma could not produce valid PointWise guidance. Try again or choose another local inference mode.");
            feedback = issue;
            continue;
          }
          this.failures = 0;
          if (this.health) this.health.expires = Date.now() + 30000;
          return choice.message.content;
        } catch (error) {
          if (error.code === "FORMAT_UNSUPPORTED" && this.structuredOutput) {
            this.structuredOutput = false;
            continue;
          }
          if (error.code === "REASONING_UNSUPPORTED" && this.reasoningControl) {
            this.reasoningControl = false;
            continue;
          }
          if (!error.transient || totalSignal.aborted) throw error;
          this.health = null;
          const wait = Math.max(300, error.retryAfterMs);
          if (!retries || Date.now() + wait >= deadline) throw error;
          retries -= 1;
          await pause(wait, totalSignal);
        }
      }
    } catch (error) {
      if (error.transient || ["TIMEOUT", "RESOURCES", "PROTOCOL"].includes(error.code)) {
        this.health = null;
        if (++this.failures >= 2) this.unavailableUntil = Date.now() + config.cooldownMs;
      }
      if (error.code === "MODEL") this.health = null;
      if (error.name === "AbortError" || error.name === "TimeoutError") {
        throw new LocalInferenceError(error.name === "TimeoutError" ? "TIMEOUT" : "CANCELLED",
          error.name === "TimeoutError" ? TIMEOUT : "Local inference was cancelled.");
      }
      throw error;
    } finally {
      this.busy = false;
    }
  }
}
