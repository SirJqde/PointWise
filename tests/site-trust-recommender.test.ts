// ============================================================
// Tests — site-trust-recommender.test.ts
// Verifies 3-layer trust pipeline (Layers A/B/C), eTLD+1,
// typosquat detection, RDAP/PageRank verdict rules, local catalog
// fast path, and trust-weighted fallback reranking.
// ============================================================

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  recommendationsToSearchItems,
  recommendSites,
} from "../lib/site-recommender.js";
import {
  extractETLDPlusOne,
  getCatalogEntries,
  getTrancoCount,
  levenshteinDistance,
  syncBlocklists,
  verifyDomain,
} from "../lib/site-trust.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function normalizedCatalogVector(domainSubstring: string): number[] {
  const entry = getCatalogEntries().find((e) => e.domain.includes(domainSubstring));
  if (!entry) throw new Error(`Missing catalog entry for ${domainSubstring}`);
  const scale = entry.embedding_scale ?? 1;
  const vec = entry.embedding.map((q) => q * scale);
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  return vec.map((v) => v / norm);
}

describe("site-trust — 3-Layer Domain Trust Pipeline", () => {
  it("bundles verified catalog and Tranco 50K domains", () => {
    expect(getCatalogEntries().length).toBeGreaterThanOrEqual(90);
    expect(getTrancoCount()).toBeGreaterThanOrEqual(50_000);
  });

  it("extracts eTLD+1 across single and multi-part suffixes", () => {
    expect(extractETLDPlusOne("www.irctc.co.in")).toBe("irctc.co.in");
    expect(extractETLDPlusOne("sarathi.parivahan.gov.in")).toBe("parivahan.gov.in");
    expect(extractETLDPlusOne("docs.github.com")).toBe("github.com");
    expect(levenshteinDistance("irctc.co.in", "irctcc.co.in")).toBe(1);
  });

  it("Layer A: blocks non-HTTPS, punycode, embedded credentials, blocklist, and typosquats", async () => {
    const httpRes = await verifyDomain("http://parivahan.gov.in");
    expect(httpRes.verdict).toBe("BLOCKED");
    expect(httpRes.layer).toBe("A");

    const punyRes = await verifyDomain("https://xn--pypal-4ve.com");
    expect(punyRes.verdict).toBe("BLOCKED");

    const credRes = await verifyDomain("https://google.com@evil.example");
    expect(credRes.verdict).toBe("BLOCKED");

    const blocklistRes = await verifyDomain("https://bad-phish.example/login", {
      blocklistOverride: new Set(["bad-phish.example"]),
    });
    expect(blocklistRes.verdict).toBe("BLOCKED");

    const typoRes = await verifyDomain("https://irctcc.co.in");
    expect(typoRes.verdict).toBe("BLOCKED");
    expect(typoRes.reason).toContain("typosquat");
  });

  it("Layer B: resolves official catalog, gov suffixes, and Tranco domains offline", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const official = await verifyDomain("https://parivahan.gov.in");
    expect(official.verdict).toBe("VERIFIED_OFFICIAL");
    expect(official.layer).toBe("B");

    const govSuffix = await verifyDomain("https://custom-agency.gov.in/portal");
    expect(govSuffix.verdict).toBe("VERIFIED_OFFICIAL");
    expect(govSuffix.layer).toBe("B");

    const trancoOnly = await verifyDomain("https://mozilla.org/firefox");
    expect(trancoOnly.verdict).toBe("ESTABLISHED");
    expect(trancoOnly.layer).toBe("B");

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("Layer C: classifies new vs established vs unverified via RDAP and Open PageRank", async () => {
    const recentIso = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
    const oldIso = new Date(Date.now() - 800 * 24 * 60 * 60 * 1000).toISOString();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("rdap.org/domain/brandnew-unknown-xyz.com")) {
          return {
            ok: true,
            json: async () => ({
              events: [{ eventAction: "registration", eventDate: recentIso }],
            }),
          };
        }
        if (input.includes("rdap.org/domain/aged-reputable-xyz.org")) {
          return {
            ok: true,
            json: async () => ({
              events: [{ eventAction: "registration", eventDate: oldIso }],
            }),
          };
        }
        if (input.includes("openpagerank.com")) {
          return {
            ok: true,
            json: async () => ({
              response: [{ domain: "aged-reputable-xyz.org", page_rank_decimal: 4.6 }],
            }),
          };
        }
        return { ok: false, status: 404 };
      })
    );

    const newDom = await verifyDomain("https://brandnew-unknown-xyz.com", {
      bypassCache: true,
    });
    expect(newDom.verdict).toBe("CAUTION_NEW_DOMAIN");
    expect(newDom.layer).toBe("C");
    expect(newDom.domainAgeDays).toBeLessThan(90);

    const agedDom = await verifyDomain("https://aged-reputable-xyz.org", {
      bypassCache: true,
      oprApiKey: "test-opr-key",
    });
    expect(agedDom.verdict).toBe("ESTABLISHED");
    expect(agedDom.pageRank).toBe(4.6);

    const agedNoOpr = await verifyDomain("https://aged-reputable-xyz.org", {
      bypassCache: true,
    });
    expect(agedNoOpr.verdict).toBe("UNVERIFIED");
  });

  it("syncs URLhaus and OpenPhish feeds into chrome.storage.local", async () => {
    const store: Record<string, unknown> = {};
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: (_k: string, cb: (v: Record<string, unknown>) => void) => cb(store),
          set: (v: Record<string, unknown>, cb: () => void) => {
            Object.assign(store, v);
            cb();
          },
        },
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("urlhaus")) {
          return {
            ok: true,
            text: async () => "# comment\nhttps://malware-host.example/payload.exe\n",
          };
        }
        return {
          ok: true,
          text: async () => "https://phish-target.example/signin\n",
        };
      })
    );

    const res = await syncBlocklists();
    expect(res.count).toBe(2);

    const blocked = await verifyDomain("https://phish-target.example/signin");
    expect(blocked.verdict).toBe("BLOCKED");
  });
});

describe("site-recommender — Local Catalog Fast Path & Fallback Reranking", () => {
  it("returns top 3 catalog matches with 0 network calls when top_sim >= 0.55", async () => {
    const queryVec = normalizedCatalogVector("parivahan.gov.in");
    const searchFallbackSpy = vi.fn();
    const verifySpy = vi.fn();

    const res = await recommendSites("renew driving licence", "en", {
      embedTextsOverride: async () => [queryVec],
      searchFallbackOverride: searchFallbackSpy,
      verifyDomainOverride: verifySpy,
    });

    expect(res.source).toBe("local_catalog");
    expect(res.topSim).toBeGreaterThan(0.95);
    expect(res.results).toHaveLength(3);
    expect(res.results[0]?.domain).toBe("parivahan.gov.in");
    expect(res.results[0]?.trustVerdict).toBe("VERIFIED_OFFICIAL");
    expect(searchFallbackSpy).not.toHaveBeenCalled();
    expect(verifySpy).not.toHaveBeenCalled();
  });

  it("falls back to web search, deduplicates eTLD+1, drops BLOCKED, and reranks with trust bonus", async () => {
    // Orthogonal query vector forces topSim < 0.55 on catalog
    const dim = getCatalogEntries()[0]!.embedding.length;
    const zeroish = new Array<number>(dim).fill(0);
    const ortho = [...zeroish];
    ortho[0] = 1;

    // Survivor 0: unverified (sim ~ 0.65, bonus 0 => 0.65)
    // Survivor 1: verified official (sim ~ 0.60, bonus +0.15 => 0.75 -> wins!)
    // Survivor 2: caution new domain (sim ~ 0.70, bonus -0.25 => 0.45)
    const vecSim65 = [...zeroish];
    vecSim65[0] = 0.65;
    vecSim65[1] = Math.sqrt(1 - 0.65 * 0.65);

    const vecSim60 = [...zeroish];
    vecSim60[0] = 0.6;
    vecSim60[2] = Math.sqrt(1 - 0.6 * 0.6);

    const vecSim70 = [...zeroish];
    vecSim70[0] = 0.7;
    vecSim70[3] = Math.sqrt(1 - 0.7 * 0.7);

    const embedMock = vi.fn(async (texts: string[]) => {
      if (texts.length === 1) return [ortho];
      return [vecSim65, vecSim60, vecSim70];
    });

    const res = await recommendSites("obscure niche service", "en", {
      embedTextsOverride: embedMock,
      searchFallbackOverride: async () => [
        { title: "Blocked Phish", url: "https://evil-phish.test/a", snippet: "bad" },
        { title: "Unverified Site", url: "https://niche-blog.test/page1", snippet: "blog" },
        { title: "Duplicate eTLD", url: "https://sub.niche-blog.test/page2", snippet: "dup" },
        { title: "Official Portal", url: "https://official.gov.in/apply", snippet: "gov" },
        { title: "New Domain", url: "https://brandnew.test/start", snippet: "new" },
      ],
      verifyDomainOverride: async (url: string) => {
        if (url.includes("evil-phish.test")) {
          return {
            url,
            domain: "evil-phish.test",
            hostname: "evil-phish.test",
            verdict: "BLOCKED",
            reason: "Blocked",
            layer: "A",
            domainAgeDays: null,
            pageRank: null,
          };
        }
        if (url.includes("official.gov.in")) {
          return {
            url,
            domain: "official.gov.in",
            hostname: "official.gov.in",
            verdict: "VERIFIED_OFFICIAL",
            reason: "Official",
            layer: "B",
            domainAgeDays: null,
            pageRank: null,
          };
        }
        if (url.includes("brandnew.test")) {
          return {
            url,
            domain: "brandnew.test",
            hostname: "brandnew.test",
            verdict: "CAUTION_NEW_DOMAIN",
            reason: "10 days old",
            layer: "C",
            domainAgeDays: 10,
            pageRank: null,
          };
        }
        return {
          url,
          domain: "niche-blog.test",
          hostname: "niche-blog.test",
          verdict: "UNVERIFIED",
          reason: "Unknown",
          layer: "C",
          domainAgeDays: 200,
          pageRank: null,
        };
      },
    });

    expect(res.source).toBe("web_fallback");
    expect(res.results).toHaveLength(3);
    // Blocked site dropped; duplicate sub.niche-blog.test dropped; official.gov.in ranks #1 via +0.15 bonus
    expect(res.results.map((r) => r.domain)).toEqual([
      "official.gov.in",
      "niche-blog.test",
      "brandnew.test",
    ]);
    expect(res.results[0]?.finalScore).toBeCloseTo(0.75, 4);

    const searchItems = recommendationsToSearchItems(res.results);
    expect(searchItems[0]?.trustBadge).toContain("Verified Official");
    expect(searchItems[2]?.warnings[0]).toContain("10 days old");
  });

  it("formats Tavily and Brave search API fallback requests when configured", async () => {
    const dim = getCatalogEntries()[0]!.embedding.length;
    const ortho = new Array<number>(dim).fill(0);
    ortho[0] = 1;
    const docVec = new Array<number>(dim).fill(0);
    docVec[0] = 0.8;
    docVec[1] = 0.6;

    const embedMock = vi.fn(async (texts: string[]) =>
      texts.length === 1 ? [ortho] : texts.map(() => docVec)
    );
    const verifyOk = async (url: string) => ({
      url,
      domain: extractETLDPlusOne(new URL(url).hostname),
      hostname: new URL(url).hostname,
      verdict: "ESTABLISHED" as const,
      reason: "Established",
      layer: "B" as const,
      domainAgeDays: null,
      pageRank: null,
    });

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === "https://api.tavily.com/search") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        expect(init?.method).toBe("POST");
        expect(body["api_key"]).toBe("dummy-tavily-token");
        expect(body["max_results"]).toBe(6);
        return {
          ok: true,
          json: async () => ({
            results: [
              { title: "Tavily Hit", url: "https://mozilla.org/docs", content: "Docs" },
            ],
          }),
        };
      }
      if (input.startsWith("https://api.search.brave.com/res/v1/web/search")) {
        const url = new URL(input);
        expect(url.searchParams.get("q")).toBe("obscure niche service");
        expect(url.searchParams.get("count")).toBe("6");
        expect((init?.headers as Record<string, string>)["X-Subscription-Token"]).toBe(
          "dummy-brave-token"
        );
        return {
          ok: true,
          json: async () => ({
            web: {
              results: [
                { title: "Brave Hit", url: "https://github.com/features", description: "Code" },
              ],
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });
    vi.stubGlobal("fetch", fetchMock);

    const tavilyRes = await recommendSites("obscure niche service", "en", {
      embedTextsOverride: embedMock,
      verifyDomainOverride: verifyOk,
      searchConfig: { provider: "tavily", apiKey: "dummy-tavily-token" },
    });
    expect(tavilyRes.source).toBe("web_fallback");
    expect(tavilyRes.results[0]?.domain).toBe("mozilla.org");

    const braveRes = await recommendSites("obscure niche service", "en", {
      embedTextsOverride: embedMock,
      verifyDomainOverride: verifyOk,
      searchConfig: { provider: "brave", apiKey: "dummy-brave-token" },
    });
    expect(braveRes.source).toBe("web_fallback");
    expect(braveRes.results[0]?.domain).toBe("github.com");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("supplements catalog matches with live Web Search API verification when preferWebSearchApi is enabled", async () => {
    const queryVec = normalizedCatalogVector("parivahan.gov.in");
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        results: [
          { title: "Official Portal", url: "https://sarathi.parivahan.gov.in/apply", content: "DL" },
          { title: "Unsafe Non-HTTPS", url: "http://fake-dl.example/login", content: "bad" },
        ],
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await recommendSites("renew driving licence", "en", {
      embedTextsOverride: async () => [queryVec, queryVec],
      searchConfig: {
        provider: "tavily",
        apiKey: "dummy-tavily-token",
        preferWebSearchApi: true,
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.source).toBe("web_fallback");
    expect(res.results.every((r) => r.trustVerdict !== "BLOCKED")).toBe(true);
    expect(res.results.some((r) => r.domain === "parivahan.gov.in")).toBe(true);
  });
});
