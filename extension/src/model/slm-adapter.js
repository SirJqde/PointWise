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

export const OFFSCREEN_SLM_MESSAGE = "pw:slm:infer";

export class LocalSlmAdapter {
  constructor(deps = {}) {
    this.id = "slm-local";
    this.kind = "local";
    this.runner = deps.slmRunner || null;
    this.chromeApi = deps.chromeApi || globalThis.chrome;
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

  async runInference(task, prompt) {
    if (typeof this.runner === "function") {
      const result = await this.runner({ task, system: SYSTEM_INSTRUCTION, prompt, modelName: this.modelName });
      return typeof result === "string" ? parseJsonText(result) : result;
    }

    if (typeof globalThis.LanguageModel?.create === "function") {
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
        return typeof response.data === "string" ? parseJsonText(response.data) : response.data;
      }
      if (response?.error) {
        throw new Error(response.error);
      }
    }

    const err = new Error(
      "Local SLM engine is not attached yet. Attach your WebGPU/ONNX/WebLLM inference handler in src/offscreen/slm-host.js or switch to Gemini API in Settings."
    );
    err.code = "SLM_NOT_CONFIGURED";
    throw err;
  }

  async ensureOffscreenHost() {
    if (!this.chromeApi?.offscreen) return;
    const exists = await this.chromeApi.offscreen.hasDocument?.();
    if (exists) return;
    await this.chromeApi.offscreen.createDocument({
      url: "src/offscreen/slm-host.html",
      reasons: ["WORKERS"],
      justification: "Run local PointWise SLM inference in an isolated offscreen context."
    });
  }

  async assessQuery(input) {
    const raw = await this.runInference("assess_query", buildAssessQueryPrompt(input));
    return normalizeAssessment(raw);
  }

  async rankOfficialSites(input) {
    const raw = await this.runInference("rank_sites", buildRankSitesPrompt(input));
    return Array.isArray(raw?.rankings) ? raw.rankings : [];
  }

  async createActionPlan(input) {
    const raw = await this.runInference("action_plan", buildActionPlanPrompt(input));
    return normalizeActionPlan(raw);
  }

  async decideNextAction(input) {
    const validIds = new Set((input?.filteredDom?.elements || []).map((e) => e.id));
    const raw = await this.runInference("next_action", buildNextActionPrompt(input));
    return normalizeDecision(raw, validIds);
  }

  async dispose() {
    if (this.chromeApi?.offscreen?.closeDocument) {
      const exists = await this.chromeApi.offscreen.hasDocument?.();
      if (exists) await this.chromeApi.offscreen.closeDocument();
    }
  }
}
