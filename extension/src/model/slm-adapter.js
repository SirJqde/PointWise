import {
  normalizeActionPlan,
  normalizeAssessment,
  normalizeDecision
} from "../contracts/model-interface.js";
import { parseJsonText } from "./gemini-adapter.js";
import {
  SYSTEM_INSTRUCTION,
  buildActionPlanPrompt,
  buildAssessQueryPrompt,
  buildNextActionPrompt,
  buildRankSitesPrompt
} from "./prompts.js";

import { ensureOffscreenHost } from "./offscreen-host.js";
import { localValidationContext, validateLocalOutput } from "./local-output.js";
import { withInferenceDeadline } from "./lm-studio-config.js";

export const OFFSCREEN_SLM_MESSAGE = "pw:slm:infer";

export class LocalSlmAdapter {
  constructor(deps = {}) {
    this.id = "slm-local";
    this.kind = "local";
    this.runner = deps.slmRunner || null;
    this.chromeApi = deps.chromeApi || globalThis.chrome;
    this.allowChromeLanguageModel = deps.allowChromeLanguageModel === true;
    this.signal = deps.signal;
    this.onProviderStatus = deps.onProviderStatus;
    this.modelName = "local-slm";
    this.slmEndpoint = "";
  }

  async init(config = {}) {
    this.modelName = String(config.modelName || "local-slm").trim();
    this.slmEndpoint = String(config.slmEndpoint || "").trim();
    if (typeof config.slmRunner === "function") {
      this.runner = config.slmRunner;
    }
  }

  async runPrimary(task, prompt) {
    if (typeof this.runner === "function") {
      const result = await this.runner({ task, system: SYSTEM_INSTRUCTION, prompt, modelName: this.modelName });
      return typeof result === "string" ? parseJsonText(result) : result;
    }

    if (this.allowChromeLanguageModel && typeof globalThis.LanguageModel?.create === "function") {
      const session = await globalThis.LanguageModel.create({
        initialPrompts: [{ role: "system", content: SYSTEM_INSTRUCTION }]
      });
      try {
        const text = await session.prompt(prompt);
        return parseJsonText(text);
      } finally {
        session.destroy?.();
      }
    }

    if (this.chromeApi?.offscreen && this.chromeApi?.runtime?.sendMessage) {
      await this.ensureOffscreenHost();
      const response = await this.chromeApi.runtime.sendMessage({
        type: OFFSCREEN_SLM_MESSAGE,
        payload: { task, system: SYSTEM_INSTRUCTION, prompt, modelName: this.modelName, slmEndpoint: this.slmEndpoint }
      });
      if (response?.ok) {
        return response.data;
      }
      if (response?.error) {
        const error = new Error("The browser model is unavailable. Check the installed local model or choose Auto or LM Studio in Settings.");
        error.code = response.code || "PRIMARY_FAILURE";
        throw error;
      }
    }

    const err = new Error(
      "The browser model is unavailable. Check the installed local model or choose Auto or LM Studio in Settings."
    );
    err.code = "SLM_NOT_CONFIGURED";
    throw err;
  }

  async ensureOffscreenHost() {
    await ensureOffscreenHost(this.chromeApi);
  }

  async runInference(task, prompt, input) {
    if (!input) return this.runPrimary(task, prompt);
    this.onProviderStatus?.("primary-processing");
    try {
      const raw = await withInferenceDeadline(() => this.runPrimary(task, prompt), Date.now() + 60000, this.signal);
      const result = validateLocalOutput(task, raw, localValidationContext(task, input), { primary: true });
      console.info("PointWise inference", { task, provider: "qwen-webgpu", status: "accepted" });
      this.onProviderStatus?.("primary-ready");
      return result;
    } catch (error) {
      this.onProviderStatus?.("unavailable");
      throw error;
    }
  }

  async assessQuery(input) {
    const raw = await this.runInference("assess_query", buildAssessQueryPrompt(input), input);
    return normalizeAssessment(raw);
  }

  async rankOfficialSites(input) {
    const raw = await this.runInference("rank_sites", buildRankSitesPrompt(input), input);
    return Array.isArray(raw?.rankings) ? raw.rankings : [];
  }

  async createActionPlan(input) {
    const raw = await this.runInference("action_plan", buildActionPlanPrompt(input), input);
    return normalizeActionPlan(raw);
  }

  async decideNextAction(input) {
    const validIds = new Set((input?.filteredDom?.elements || []).map((e) => e.id));
    const raw = await this.runInference("next_action", buildNextActionPrompt(input), input);
    return normalizeDecision(raw, validIds);
  }

  async dispose() {
    if (this.chromeApi?.offscreen?.closeDocument) {
      const exists = await this.chromeApi.offscreen.hasDocument?.();
      if (exists) await this.chromeApi.offscreen.closeDocument();
    }
  }
}
