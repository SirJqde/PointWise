import {
  normalizeActionPlan,
  normalizeAssessment,
  normalizeDecision
} from "../contracts/model-interface.js";
import {
  SCHEMAS,
  SYSTEM_INSTRUCTION,
  buildActionPlanPrompt,
  buildAssessQueryPrompt,
  buildNextActionPrompt,
  buildRankSitesPrompt
} from "./prompts.js";

const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

export function parseJsonText(rawText) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) throw new Error("Empty model response.");
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("Model returned invalid JSON.");
  }
}

export class GeminiModelAdapter {
  constructor(deps = {}) {
    this.id = "gemini";
    this.kind = "remote";
    this.fetchImpl = deps.fetchImpl || ((...args) => globalThis.fetch(...args));
    this.apiKey = "";
    this.modelName = DEFAULT_GEMINI_MODEL;
  }

  async init(config = {}) {
    this.apiKey = String(config.geminiApiKey || "").trim();
    this.modelName = String(config.modelName || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  }

  async callGemini(userPrompt, responseSchema) {
    if (!this.apiKey) {
      const err = new Error("Gemini API key is not configured. Open Settings to add your API key.");
      err.code = "MISSING_API_KEY";
      throw err;
    }

    const url = `${GEMINI_BASE_URL}/${encodeURIComponent(this.modelName)}:generateContent`;
    const body = {
      systemInstruction: {
        parts: [{ text: SYSTEM_INSTRUCTION }]
      },
      contents: [
        {
          role: "user",
          parts: [{ text: userPrompt }]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json",
        responseSchema
      }
    };

    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.apiKey
      },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      const err = new Error(`Gemini API error (${response.status}): ${errText.slice(0, 200)}`);
      err.code = `GEMINI_HTTP_${response.status}`;
      throw err;
    }

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    return parseJsonText(text);
  }

  async assessQuery(input) {
    const raw = await this.callGemini(buildAssessQueryPrompt(input), SCHEMAS.ASSESS_QUERY);
    return normalizeAssessment(raw);
  }

  async rankOfficialSites(input) {
    const raw = await this.callGemini(buildRankSitesPrompt(input), SCHEMAS.RANK_SITES);
    return Array.isArray(raw?.rankings) ? raw.rankings : [];
  }

  async createActionPlan(input) {
    const raw = await this.callGemini(buildActionPlanPrompt(input), SCHEMAS.ACTION_PLAN);
    return normalizeActionPlan(raw);
  }

  async decideNextAction(input) {
    const validIds = new Set((input?.filteredDom?.elements || []).map((e) => e.id));
    const raw = await this.callGemini(buildNextActionPrompt(input), SCHEMAS.NEXT_ACTION);
    return normalizeDecision(raw, validIds);
  }
}
