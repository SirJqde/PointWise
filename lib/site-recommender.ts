// ============================================================
// PointWise — Local-First Verified Site Recommender
// 1. Offline fast path: embed goal in Offscreen Document and
//    compare against precomputed INT8 vectors in site_catalog.json.
// 2. Live Web Search API fallback (hidden Proxy /search + Wikidata +
//    optional Tavily/Brave) -> 3-layer domain trust pipeline -> rerank.
// ============================================================

import type { GuidanceLanguage } from "./contracts.js";
import { trackedFetch } from "./diagnostics.js";
import { embedTextsViaOffscreen } from "./offscreen-bridge.js";
import { dotProduct, keywordOverlap, normalizeLabel } from "./ranker-features.js";
import weightsJson from "./ranker_weights.json";
import { searchWebIntent } from "./router.js";
import {
  extractETLDPlusOne,
  getCatalogEntries,
  verifyDomain,
  type SiteCatalogEntry,
  type SiteTrustResult,
  type TrustVerdict,
} from "./site-trust.js";
import type { SearchResultItem } from "./types.js";

export type SearchProvider = "tavily" | "brave" | "proxy";

export interface SearchConfig {
  provider?: SearchProvider;
  apiKey?: string;
  proxyUrl?: string;
  preferWebSearchApi?: boolean;
}

export interface RawWebCandidate {
  title: string;
  url: string;
  snippet: string;
}

export interface SiteRecommendation {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  category: string;
  trustVerdict: TrustVerdict;
  trustBadge: string;
  trustReason: string;
  cosineSim: number;
  trustBonus: number;
  finalScore: number;
  source: "local_catalog" | "web_fallback";
}

export interface RecommendSitesResponse {
  goal: string;
  locale: GuidanceLanguage;
  source: "local_catalog" | "web_fallback";
  topSim: number;
  results: SiteRecommendation[];
  warnings: string[];
}

export interface RecommendSitesOptions {
  embedTextsOverride?: (texts: string[]) => Promise<number[][]>;
  verifyDomainOverride?: (url: string) => Promise<SiteTrustResult>;
  searchConfig?: SearchConfig;
  searchFallbackOverride?: (goal: string) => Promise<RawWebCandidate[]>;
  forceWebSearch?: boolean;
}

export const CATALOG_SIM_THRESHOLD = 0.55;
const FALLBACK_MAX_RESULTS = 6;
const TOP_K_RETURN = 3;

export const TRUST_BONUSES: Record<Exclude<TrustVerdict, "BLOCKED">, number> = {
  VERIFIED_OFFICIAL: 0.15,
  ESTABLISHED: 0.08,
  UNVERIFIED: 0,
  CAUTION_NEW_DOMAIN: -0.25,
};

export const TRUST_BADGES: Record<TrustVerdict, string> = {
  VERIFIED_OFFICIAL: "✅ Verified Official",
  ESTABLISHED: "✔ Established",
  UNVERIFIED: "ℹ Unverified",
  CAUTION_NEW_DOMAIN: "⚠ Caution: New Domain",
  BLOCKED: "🚫 Blocked",
};

const QUERY_PREFIX = (weightsJson as { query_prefix?: string }).query_prefix ?? "";
const PASSAGE_PREFIX = (weightsJson as { passage_prefix?: string }).passage_prefix ?? "";

interface PreparedCatalogEntry {
  entry: SiteCatalogEntry;
  etld: string;
  vector: Float32Array;
}

const PREPARED_CATALOG: PreparedCatalogEntry[] = getCatalogEntries().map((entry) => {
  const scale = entry.embedding_scale ?? 1;
  const vec = new Float32Array(entry.embedding.length);
  let normSq = 0;
  for (let i = 0; i < entry.embedding.length; i++) {
    const val = (entry.embedding[i] ?? 0) * scale;
    vec[i] = val;
    normSq += val * val;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-12) {
    for (let i = 0; i < vec.length; i++) {
      vec[i] = (vec[i] ?? 0) / norm;
    }
  }
  return {
    entry,
    etld: extractETLDPlusOne(entry.domain),
    vector: vec,
  };
});

async function loadSearchConfig(override?: SearchConfig): Promise<SearchConfig> {
  if (override) return override;
  if (typeof chrome === "undefined" || !chrome.storage?.local) return {};

  return new Promise((resolve) => {
    chrome.storage.local.get(
      [
        "pw_search_config",
        "pw_search_provider",
        "pw_search_api_key",
        "pw_search_proxy_url",
        "pw_prefer_web_search",
      ],
      (items) => {
        const cfg = items?.["pw_search_config"] as SearchConfig | undefined;
        const provider =
          cfg?.provider ?? (items?.["pw_search_provider"] as SearchProvider | undefined);
        const apiKey =
          cfg?.apiKey ?? (items?.["pw_search_api_key"] as string | undefined);
        const proxyUrl =
          cfg?.proxyUrl ?? (items?.["pw_search_proxy_url"] as string | undefined);
        const preferWebSearchApi =
          cfg?.preferWebSearchApi ?? Boolean(items?.["pw_prefer_web_search"]);
        resolve({
          ...(provider ? { provider } : {}),
          ...(apiKey ? { apiKey } : {}),
          ...(proxyUrl ? { proxyUrl } : {}),
          ...(preferWebSearchApi ? { preferWebSearchApi } : {}),
        });
      }
    );
  });
}

async function fetchConfiguredSearchResults(
  goal: string,
  config: SearchConfig
): Promise<RawWebCandidate[]> {
  const apiKey = config.apiKey?.trim();
  const proxyUrl = config.proxyUrl?.trim();

  if (config.provider === "proxy" && proxyUrl) {
    const res = await trackedFetch("search", proxyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: goal, max_results: FALLBACK_MAX_RESULTS }),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: { title?: string; url?: string; snippet?: string; content?: string }[];
    };
    return (data.results ?? [])
      .filter((r) => Boolean(r.url))
      .map((r) => ({
        title: r.title?.trim() || r.url!,
        url: r.url!,
        snippet: (r.snippet ?? r.content ?? "").trim(),
      }));
  }

  if (config.provider === "brave" && apiKey) {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(goal)}&count=${FALLBACK_MAX_RESULTS}`;
    const res = await trackedFetch("search", url, {
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": apiKey,
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      web?: { results?: { title?: string; url?: string; description?: string }[] };
    };
    return (data.web?.results ?? [])
      .filter((r) => Boolean(r.url))
      .map((r) => ({
        title: r.title?.trim() || r.url!,
        url: r.url!,
        snippet: (r.description ?? "").trim(),
      }));
  }

  if ((config.provider === "tavily" || !config.provider) && apiKey) {
    const res = await trackedFetch("search", "https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query: goal,
        max_results: FALLBACK_MAX_RESULTS,
        search_depth: "basic",
      }),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: { title?: string; url?: string; content?: string }[];
    };
    return (data.results ?? [])
      .filter((r) => Boolean(r.url))
      .map((r) => ({
        title: r.title?.trim() || r.url!,
        url: r.url!,
        snippet: (r.content ?? "").trim(),
      }));
  }

  const fallback = await searchWebIntent(goal);
  return fallback.results.slice(0, FALLBACK_MAX_RESULTS).map((r) => ({
    title: r.title,
    url: r.url,
    snippet: r.snippet,
  }));
}

function deduplicateByETLDPlusOne(candidates: RawWebCandidate[]): RawWebCandidate[] {
  const seen = new Set<string>();
  const out: RawWebCandidate[] = [];
  for (const item of candidates) {
    try {
      const parsed = new URL(item.url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      const etld = extractETLDPlusOne(parsed.hostname);
      if (!etld || seen.has(etld)) continue;
      seen.add(etld);
      out.push(item);
      if (out.length >= FALLBACK_MAX_RESULTS) break;
    } catch {
      continue;
    }
  }
  return out;
}

export async function recommendSites(
  goal: string,
  locale: GuidanceLanguage = "en",
  options: RecommendSitesOptions = {}
): Promise<RecommendSitesResponse> {
  const cleanGoal = goal.trim();
  if (!cleanGoal) {
    return {
      goal: "",
      locale,
      source: "local_catalog",
      topSim: 0,
      results: [],
      warnings: ["Enter a task or website goal to find official sites."],
    };
  }

  const embedTexts = options.embedTextsOverride ?? embedTextsViaOffscreen;
  const checkTrust = options.verifyDomainOverride ?? verifyDomain;

  const queryText = `${QUERY_PREFIX}${cleanGoal}`;
  let queryVec: number[] | undefined;
  let embedAvailable = true;

  try {
    const [vec] = await embedTexts([queryText]);
    if (!vec || vec.length === 0) {
      throw new Error("Local embedder returned an empty query vector.");
    }
    queryVec = vec;
  } catch (err) {
    if (options.embedTextsOverride) {
      throw err;
    }
    embedAvailable = false;
  }

  const catalogRanked = PREPARED_CATALOG.map((item) => {
    const cosineSim =
      embedAvailable && queryVec
        ? dotProduct(queryVec, item.vector)
        : keywordOverlap(
            cleanGoal,
            normalizeLabel(`${item.entry.title} ${item.entry.domain} ${item.entry.tags.join(" ")}`)
          );
    return {
      item,
      cosineSim,
    };
  }).sort((a, b) => b.cosineSim - a.cosineSim);

  const topSim = catalogRanked[0]?.cosineSim ?? 0;
  const searchConfig = await loadSearchConfig(options.searchConfig);
  const hasSearchApiConfigured = Boolean(
    searchConfig.apiKey?.trim() || searchConfig.proxyUrl?.trim()
  );
  const shouldRunLiveSearch =
    topSim < CATALOG_SIM_THRESHOLD ||
    Boolean(options.forceWebSearch) ||
    (Boolean(searchConfig.preferWebSearchApi) && hasSearchApiConfigured);

  if (!shouldRunLiveSearch && topSim >= CATALOG_SIM_THRESHOLD) {
    const results: SiteRecommendation[] = catalogRanked
      .slice(0, TOP_K_RETURN)
      .map(({ item, cosineSim }) => {
        const verdict = item.entry.trust_tier;
        const trustBonus = TRUST_BONUSES[verdict];
        return {
          title: item.entry.title,
          url: item.entry.url,
          domain: item.etld,
          snippet: item.entry.tags[0] ?? "",
          category: item.entry.category,
          trustVerdict: verdict,
          trustBadge: TRUST_BADGES[verdict],
          trustReason: `Verified offline match (${item.entry.category}).`,
          cosineSim,
          trustBonus,
          finalScore: cosineSim + trustBonus,
          source: "local_catalog",
        };
      });

    return {
      goal: cleanGoal,
      locale,
      source: "local_catalog",
      topSim,
      results,
      warnings: [],
    };
  }

  const rawResults = options.searchFallbackOverride
    ? await options.searchFallbackOverride(cleanGoal)
    : await fetchConfiguredSearchResults(cleanGoal, searchConfig).catch(() => []);

  const deduped = deduplicateByETLDPlusOne(rawResults);
  if (deduped.length === 0 && topSim < CATALOG_SIM_THRESHOLD) {
    return {
      goal: cleanGoal,
      locale,
      source: "web_fallback",
      topSim,
      results: [],
      warnings: ["No web search results found. Try more specific keywords."],
    };
  }

  const settled = await Promise.allSettled(
    deduped.map(async (candidate) => ({
      candidate,
      trust: await checkTrust(candidate.url),
    }))
  );

  const survivors: { candidate: RawWebCandidate; trust: SiteTrustResult }[] = [];
  for (const entry of settled) {
    if (entry.status !== "fulfilled") continue;
    if (entry.value.trust.verdict === "BLOCKED") continue;
    survivors.push(entry.value);
  }

  if (survivors.length === 0 && topSim < CATALOG_SIM_THRESHOLD) {
    return {
      goal: cleanGoal,
      locale,
      source: "web_fallback",
      topSim,
      results: [],
      warnings: ["Search results were blocked by PointWise domain safety checks."],
    };
  }

  const passageTexts = survivors.map(
    ({ candidate, trust }) =>
      `${PASSAGE_PREFIX}${candidate.title} | ${trust.domain} | ${candidate.snippet}`
  );
  const passageVectors =
    embedAvailable && passageTexts.length > 0
      ? await embedTexts(passageTexts).catch(() => [])
      : [];

  const seenWebDomains = new Set<string>();
  const webScored: SiteRecommendation[] = survivors.map(({ candidate, trust }, idx) => {
    seenWebDomains.add(trust.domain);
    const vec = passageVectors[idx] ?? [];
    const cosineSim =
      embedAvailable && queryVec && vec.length > 0
        ? dotProduct(queryVec, vec)
        : keywordOverlap(
            cleanGoal,
            normalizeLabel(`${candidate.title} ${trust.domain} ${candidate.snippet}`)
          );
    const verdict = trust.verdict as Exclude<TrustVerdict, "BLOCKED">;
    const trustBonus = TRUST_BONUSES[verdict];
    return {
      title: candidate.title,
      url: trust.url || candidate.url,
      domain: trust.domain,
      snippet: candidate.snippet,
      category: "web",
      trustVerdict: trust.verdict,
      trustBadge: TRUST_BADGES[trust.verdict],
      trustReason: trust.reason,
      cosineSim,
      trustBonus,
      finalScore: cosineSim + trustBonus,
      source: "web_fallback",
    };
  });

  if (options.forceWebSearch || (searchConfig.preferWebSearchApi && hasSearchApiConfigured)) {
    for (const { item, cosineSim } of catalogRanked.slice(0, TOP_K_RETURN)) {
      if (cosineSim >= CATALOG_SIM_THRESHOLD && !seenWebDomains.has(item.etld)) {
        const verdict = item.entry.trust_tier;
        const trustBonus = TRUST_BONUSES[verdict];
        webScored.push({
          title: item.entry.title,
          url: item.entry.url,
          domain: item.etld,
          snippet: item.entry.tags[0] ?? "",
          category: item.entry.category,
          trustVerdict: verdict,
          trustBadge: TRUST_BADGES[verdict],
          trustReason: `Verified offline match (${item.entry.category}).`,
          cosineSim,
          trustBonus,
          finalScore: cosineSim + trustBonus,
          source: "local_catalog",
        });
      }
    }
  }

  webScored.sort((a, b) => b.finalScore - a.finalScore);

  return {
    goal: cleanGoal,
    locale,
    source: "web_fallback",
    topSim,
    results: webScored.slice(0, TOP_K_RETURN),
    warnings:
      webScored.length === 0
        ? ["No verified safe sites matched your goal."]
        : [],
  };
}

export function recommendationsToSearchItems(
  recs: SiteRecommendation[]
): SearchResultItem[] {
  return recs.map((r) => ({
    title: r.title,
    url: r.url,
    domain: r.domain,
    snippet: r.snippet,
    matchedKeywords: [],
    keywordScore: Math.round(Math.max(0, Math.min(1, r.cosineSim)) * 100),
    validityScore:
      r.trustVerdict === "VERIFIED_OFFICIAL"
        ? 95
        : r.trustVerdict === "ESTABLISHED"
          ? 85
          : r.trustVerdict === "CAUTION_NEW_DOMAIN"
            ? 35
            : 60,
    signals: [
      {
        name: "Trust Pipeline",
        passed: r.trustVerdict !== "CAUTION_NEW_DOMAIN" && r.trustVerdict !== "BLOCKED",
        detail: `${r.trustBadge} — ${r.trustReason}`,
      },
    ],
    warnings:
      r.trustVerdict === "CAUTION_NEW_DOMAIN"
        ? [r.trustReason]
        : [],
    trustVerdict: r.trustVerdict,
    trustBadge: r.trustBadge,
  }));
}
