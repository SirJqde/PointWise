// ============================================================
// PointWise — Extension Settings (chrome.storage.local)
// Stores Web Search API, Domain Verification keys, and AI Proxy
// fallback toggles. No Gemini API key is ever stored on the client.
// ============================================================

import { AI_PROXY_URL, DEFAULT_GEMINI_FALLBACK_MODEL } from "./gemini-client.js";
import type { SearchProvider } from "./site-recommender.js";

export type SearchProviderPreference = "auto" | SearchProvider;

export interface ExtensionSettings {
  searchProvider: SearchProviderPreference;
  searchApiKey: string;
  searchProxyUrl: string;
  preferWebSearchApi: boolean;
  gsbApiKey: string;
  oprApiKey: string;
  enableGeminiFallback: boolean;
  aiProxyUrl: string;
  geminiModel: string;
}

export const SETTINGS_STORAGE_KEYS = [
  "pw_search_config",
  "pw_search_provider",
  "pw_search_api_key",
  "pw_search_proxy_url",
  "pw_prefer_web_search",
  "pw_gsb_api_key",
  "pw_opr_api_key",
  "pw_enable_gemini_fallback",
  "pw_ai_proxy_url",
  "pw_gemini_model",
] as const;

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  searchProvider: "auto",
  searchApiKey: "",
  searchProxyUrl: "",
  preferWebSearchApi: false,
  gsbApiKey: "",
  oprApiKey: "",
  enableGeminiFallback: true,
  aiProxyUrl: AI_PROXY_URL,
  geminiModel: DEFAULT_GEMINI_FALLBACK_MODEL,
};

export async function loadExtensionSettings(): Promise<ExtensionSettings> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return { ...DEFAULT_EXTENSION_SETTINGS };
  }

  return new Promise((resolve) => {
    chrome.storage.local.get([...SETTINGS_STORAGE_KEYS], (items) => {
      const cfg = items?.["pw_search_config"] as
        | { provider?: SearchProvider; apiKey?: string; proxyUrl?: string }
        | undefined;
      const rawProvider =
        cfg?.provider ?? (items?.["pw_search_provider"] as SearchProviderPreference | undefined);
      const searchProvider: SearchProviderPreference =
        rawProvider === "tavily" || rawProvider === "brave" || rawProvider === "proxy"
          ? rawProvider
          : "auto";

      const fallbackFlag = items?.["pw_enable_gemini_fallback"];
      resolve({
        searchProvider,
        searchApiKey: String(cfg?.apiKey ?? items?.["pw_search_api_key"] ?? "").trim(),
        searchProxyUrl: String(cfg?.proxyUrl ?? items?.["pw_search_proxy_url"] ?? "").trim(),
        preferWebSearchApi: Boolean(items?.["pw_prefer_web_search"]),
        gsbApiKey: String(items?.["pw_gsb_api_key"] ?? "").trim(),
        oprApiKey: String(items?.["pw_opr_api_key"] ?? "").trim(),
        enableGeminiFallback: fallbackFlag === undefined ? true : Boolean(fallbackFlag),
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
    ...current,
    ...partial,
    searchApiKey: (partial.searchApiKey ?? current.searchApiKey).trim(),
    searchProxyUrl: (partial.searchProxyUrl ?? current.searchProxyUrl).trim(),
    gsbApiKey: (partial.gsbApiKey ?? current.gsbApiKey).trim(),
    oprApiKey: (partial.oprApiKey ?? current.oprApiKey).trim(),
    enableGeminiFallback: partial.enableGeminiFallback ?? current.enableGeminiFallback,
    aiProxyUrl: (partial.aiProxyUrl ?? current.aiProxyUrl).trim() || AI_PROXY_URL,
    geminiModel:
      (partial.geminiModel ?? current.geminiModel).trim() || DEFAULT_GEMINI_FALLBACK_MODEL,
  };

  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    const searchConfig: Record<string, string> = {};
    if (next.searchProvider !== "auto") searchConfig["provider"] = next.searchProvider;
    if (next.searchApiKey) searchConfig["apiKey"] = next.searchApiKey;
    if (next.searchProxyUrl) searchConfig["proxyUrl"] = next.searchProxyUrl;

    await new Promise<void>((resolve) => {
      chrome.storage.local.set(
        {
          pw_search_config: searchConfig,
          pw_search_provider: next.searchProvider === "auto" ? "" : next.searchProvider,
          pw_search_api_key: next.searchApiKey,
          pw_search_proxy_url: next.searchProxyUrl,
          pw_prefer_web_search: next.preferWebSearchApi,
          pw_gsb_api_key: next.gsbApiKey,
          pw_opr_api_key: next.oprApiKey,
          pw_enable_gemini_fallback: next.enableGeminiFallback,
          pw_ai_proxy_url: next.aiProxyUrl,
          pw_gemini_model: next.geminiModel,
        },
        () => resolve()
      );
    });
  }

  return next;
}
