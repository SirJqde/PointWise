// ============================================================
// PointFlow — Model & Proxy Settings (chrome.storage.local)
// Retains model mode selection, proxy model choice, and proxy
// server URL. No API keys are stored on the extension client.
// ============================================================

import { AI_PROXY_URL, DEFAULT_GEMINI_FALLBACK_MODEL } from "./gemini-client.js";
import type { EngineMode, ModelSettingsPayload } from "./types.js";

export type { EngineMode };

export interface ExtensionSettings extends ModelSettingsPayload {}

export const PROXY_MODEL_OPTIONS = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite (Recommended)" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash" },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite" },
  { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash (Auto-Routed)" },
  { id: "openrouter/free", label: "OpenRouter Free (Auto)" },
  { id: "meta-llama/llama-3.3-70b-instruct:free", label: "Llama 3.3 70B (Free)" },
  { id: "qwen/qwen-2.5-72b-instruct:free", label: "Qwen 2.5 72B (Free)" },
  { id: "mistralai/mistral-small-3.1-24b-instruct:free", label: "Mistral Small 3.1 24B (Free)" },
  { id: "google/gemma-3-27b-it:free", label: "Gemma 3 27B (Free)" },
  { id: "openai/gpt-4o-mini", label: "GPT-4o Mini" },
  { id: "anthropic/claude-3.5-haiku", label: "Claude 3.5 Haiku" },
] as const;

export const SETTINGS_STORAGE_KEYS = [
  "pw_engine_mode",
  "pw_enable_gemini_fallback",
  "pw_ai_proxy_url",
  "pw_gemini_model",
] as const;

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  engineMode: "hybrid",
  aiProxyUrl: AI_PROXY_URL,
  geminiModel: DEFAULT_GEMINI_FALLBACK_MODEL,
};

function normalizeEngineMode(rawMode: unknown, legacyFallbackFlag: unknown): EngineMode {
  if (rawMode === "hybrid" || rawMode === "local" || rawMode === "proxy") {
    return rawMode;
  }
  if (legacyFallbackFlag === false) return "local";
  return "hybrid";
}

export async function loadExtensionSettings(): Promise<ExtensionSettings> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return { ...DEFAULT_EXTENSION_SETTINGS };
  }

  return new Promise((resolve) => {
    chrome.storage.local.get([...SETTINGS_STORAGE_KEYS], (items) => {
      const engineMode = normalizeEngineMode(
        items?.["pw_engine_mode"],
        items?.["pw_enable_gemini_fallback"]
      );
      resolve({
        engineMode,
        aiProxyUrl: String(items?.["pw_ai_proxy_url"] ?? "").trim() || AI_PROXY_URL,
        geminiModel:
          String(items?.["pw_gemini_model"] ?? "").trim() || DEFAULT_GEMINI_FALLBACK_MODEL,
      });
    });
  });
}

export async function saveExtensionSettings(
  partial: Partial<ExtensionSettings>
): Promise<ExtensionSettings> {
  const current = await loadExtensionSettings();
  const next: ExtensionSettings = {
    engineMode: normalizeEngineMode(partial.engineMode ?? current.engineMode, undefined),
    aiProxyUrl: (partial.aiProxyUrl ?? current.aiProxyUrl).trim() || AI_PROXY_URL,
    geminiModel:
      (partial.geminiModel ?? current.geminiModel).trim() || DEFAULT_GEMINI_FALLBACK_MODEL,
  };

  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    await new Promise<void>((resolve) => {
      chrome.storage.local.set(
        {
          pw_engine_mode: next.engineMode,
          pw_enable_gemini_fallback: next.engineMode !== "local",
          pw_ai_proxy_url: next.aiProxyUrl,
          pw_gemini_model: next.geminiModel,
        },
        () => resolve()
      );
    });
  }

  return next;
}

export function formatEngineSummary(settings: ExtensionSettings): string {
  const modelOpt = PROXY_MODEL_OPTIONS.find((m) => m.id === settings.geminiModel);
  const shortModel = modelOpt
    ? modelOpt.label.replace(/\s*\(.*?\)\s*/g, "")
    : settings.geminiModel;
  if (settings.engineMode === "local") return "Local SLM (Offline)";
  if (settings.engineMode === "proxy") return `Proxy · ${shortModel}`;
  return `Local SLM + ${shortModel}`;
}
