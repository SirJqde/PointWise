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

const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";
const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";

const OUTPUT_HINTS = {
  ASSESS_QUERY:
    'Return valid JSON: {"sufficient": boolean, "clarifiedContext": {"state"?: string, "city"?: string, "category"?: string, "serviceType"?: string}, "siteQueryHint"?: string, "questions": [{"id": string, "prompt": string, "options"?: string[]}]}',
  RANK_SITES:
    'Return valid JSON: {"rankings": [{"id": string, "relevanceScore": number, "reason": string}]}',
  ACTION_PLAN:
    'Return valid JSON: {"title": string, "summary": string, "steps": [{"stepNumber": number, "title": string, "description": string}]}',
  NEXT_ACTION:
    'Return valid JSON: {"status": "guide"|"recover"|"complete"|"uncertain", "targetId": string|null, "actionType": "click"|"input"|"select"|"navigate_back"|"read", "instruction": string, "stepIndex"?: number}'
};

export class GroqModelAdapter {
  constructor(deps = {}) {
    this.id = "groq";
    this.kind = "remote";
    this.fetchImpl = deps.fetchImpl || ((...args) => globalThis.fetch(...args));
    this.apiKey = "";
    this.modelName = DEFAULT_GROQ_MODEL;
  }

  async init(config = {}) {
    this.apiKey = String(config.groqApiKey || config.apiKey || "").trim();
    this.modelName = String(config.modelName || DEFAULT_GROQ_MODEL).trim() || DEFAULT_GROQ_MODEL;
  }

  async callGroq(userPrompt, outputHint) {
    if (!this.apiKey) {
      const err = new Error("Groq API key is not configured. Open Settings to add your Groq API key.");
      err.code = "MISSING_API_KEY";
      throw err;
    }

    const body = {
      model: this.modelName,
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `${SYSTEM_INSTRUCTION}\n${outputHint}`
        },
        {
          role: "user",
          content: userPrompt
        }
      ]
    };

    const response = await this.fetchImpl(GROQ_CHAT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`
      },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      const err = new Error(`Groq API error (${response.status}): ${errText.slice(0, 200)}`);
      err.code = `GROQ_HTTP_${response.status}`;
      throw err;
    }

    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content || "";
    return parseJsonText(text);
  }

  async assessQuery(input) {
    const raw = await this.callGroq(buildAssessQueryPrompt(input), OUTPUT_HINTS.ASSESS_QUERY);
    return normalizeAssessment(raw);
  }

  async rankOfficialSites(input) {
    const raw = await this.callGroq(buildRankSitesPrompt(input), OUTPUT_HINTS.RANK_SITES);
    return Array.isArray(raw?.rankings) ? raw.rankings : [];
  }

  async createActionPlan(input) {
    const raw = await this.callGroq(buildActionPlanPrompt(input), OUTPUT_HINTS.ACTION_PLAN);
    return normalizeActionPlan(raw);
  }

  async decideNextAction(input) {
    const validIds = new Set((input?.filteredDom?.elements || []).map((e) => e.id));
    const raw = await this.callGroq(buildNextActionPrompt(input), OUTPUT_HINTS.NEXT_ACTION);
    return normalizeDecision(raw, validIds);
  }
}
