import { LocalSlmAdapter } from "./slm-adapter.js";
import { localValidationContext, validateLocalOutput } from "./local-output.js";
import { LM_STUDIO_CANCEL, LM_STUDIO_MESSAGE, LocalInferenceError, readLmStudioConfig, withInferenceDeadline } from "./lm-studio-config.js";
import { redactLmPrompt } from "./lm-studio-prompts.js";

// The verified installed Qwen baseline took 22 seconds just to initialize.
const PRIMARY_LIMIT_MS = 45000;
const activePrimary = new WeakSet();
const primaryCooldowns = new WeakMap();
let workerInstanceId;

export async function processLmStudioInference(transport, { task, prompt, deadline, context }, signal, telemetry) {
  let data;
  const content = await transport.generate({
    task, prompt, deadline, signal,
    feedbackFor(text) {
      try {
        data = validateLocalOutput(task, text, context);
        return "";
      } catch (error) {
        if (error.code !== "INVALID_OUTPUT") throw error;
        telemetry?.({ raw: text, error: error.message });
        return error.message;
      }
    }
  });
  telemetry?.({ raw: content, value: data });
  return data;
}

export class LmStudioAdapter extends LocalSlmAdapter {
  constructor(deps, mode) {
    super(deps);
    this.id = mode;
    this.inferInHost = deps.lmStudioInfer;
    this.primary = mode === "auto" ? new LocalSlmAdapter(deps) : null;
    this.primaryKey = deps.slmRunner || this.chromeApi || this.primary;
  }

  async init(settings) {
    try {
      this.config = readLmStudioConfig(settings);
    } catch (error) {
      if (!this.primary) throw error;
      this.configError = error;
    }
    if (this.primary) {
      this.primary.allowChromeLanguageModel = false;
      await this.primary.init({ ...settings, modelName: settings.primaryModelName || settings.modelName || "local-slm" });
      this.primaryKey = this.primary.runner || this.primaryKey;
    }
  }

  async runInference(task, prompt, input) {
    const context = localValidationContext(task, input);
    let gemmaError;
    this.onProviderStatus?.("lm-studio-processing");
    try {
      return await this.runGemma(task, prompt, context);
    } catch (error) {
      if (!this.primary || error.code === "CANCELLED" || this.signal?.aborted ||
          activePrimary.has(this.primaryKey) || (primaryCooldowns.get(this.primaryKey) || 0) > Date.now()) {
        if (!this.signal?.aborted) this.onProviderStatus?.("unavailable");
        throw error;
      }
      gemmaError = error;
      console.info("PointWise inference", { task, provider: "lm-studio-gemma", fallback: error.code || "LM_STUDIO_FAILURE" });
    }

    this.onProviderStatus?.("switching");
    try {
      const result = await withInferenceDeadline(() => {
        activePrimary.add(this.primaryKey);
        return this.primary.runPrimary(task, prompt).finally(() => activePrimary.delete(this.primaryKey));
      }, Date.now() + PRIMARY_LIMIT_MS, this.signal);
      const value = validateLocalOutput(task, result, context, { primary: true });
      console.info("PointWise inference", { task, provider: "qwen-webgpu", status: "accepted" });
      this.onProviderStatus?.("primary-ready");
      return value;
    } catch (error) {
      if (error.code !== "CANCELLED") {
        if (error.code !== "INVALID_OUTPUT") primaryCooldowns.set(this.primaryKey, Date.now() + (this.config?.cooldownMs ?? 15000));
        this.onProviderStatus?.("unavailable");
      }
      throw error.code === "CANCELLED" ? error : gemmaError;
    }
  }

  async runGemma(task, prompt, context) {
    if (this.configError) throw this.configError;
    const deadline = Date.now() + this.config.timeoutMs;
    const requestId = globalThis.crypto.randomUUID();
    workerInstanceId ??= globalThis.crypto.randomUUID();
    const request = { requestId, workerInstanceId, task, prompt: redactLmPrompt(prompt), context, deadline, config: this.config };
    const cancel = () => this.chromeApi?.runtime?.sendMessage?.({ type: LM_STUDIO_CANCEL, requestId })?.catch(() => {});
    this.signal?.addEventListener("abort", cancel, { once: true });
    try {
      const response = await withInferenceDeadline(async () => {
        if (this.inferInHost) return this.inferInHost(request, this.signal);
        try {
          await this.ensureOffscreenHost();
          if (this.signal?.aborted) throw new LocalInferenceError("CANCELLED", "Local inference was cancelled.");
          return await this.chromeApi.runtime.sendMessage({ type: LM_STUDIO_MESSAGE, payload: request });
        } catch (error) {
          if (error instanceof LocalInferenceError) throw error;
          throw new LocalInferenceError("DISCONNECTED", "The local inference connection was interrupted. Retry the request.");
        }
      }, deadline, this.signal);
      if (response?.requestId !== requestId) {
        throw new LocalInferenceError("DISCONNECTED", "The local inference connection was interrupted. Retry the request.");
      }
      if (!response.ok) throw new LocalInferenceError(response.code, response.error);
      const result = validateLocalOutput(task, response.data, context);
      console.info("PointWise inference", { task, provider: "lm-studio-gemma", status: "accepted" });
      this.onProviderStatus?.("lm-studio-ready");
      return result;
    } catch (error) {
      if (error.code === "TIMEOUT") cancel();
      throw error;
    } finally {
      this.signal?.removeEventListener("abort", cancel);
    }
  }
}
