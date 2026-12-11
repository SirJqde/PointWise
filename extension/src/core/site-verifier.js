const OFFICIAL_SUFFIXES = ["gov.in", "nic.in"];

export function isOfficialIndianGovUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (!host || host.includes("..")) return false;
  return OFFICIAL_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

export function extractHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

export function searchCuratedDatabase(sitesDb, { query = "", context = {}, limit = 6 } = {}) {
  const sites = Array.isArray(sitesDb?.sites) ? sitesDb.sites : [];
  const contextText = Object.values(context || {}).join(" ");
  const queryTokens = tokenize(`${query} ${contextText}`);
  const stateFilter = String(context?.state || "").trim().toLowerCase();
  const cityFilter = String(context?.city || "").trim().toLowerCase();

  const scored = sites
    .filter((site) => isOfficialIndianGovUrl(site.url))
    .map((site) => {
      const nameLower = site.name.toLowerCase();
      const descLower = site.description.toLowerCase();
      const siteState = String(site.state || "").toLowerCase();
      const keywords = (site.keywords || []).map((k) => k.toLowerCase());
      const haystack = `${nameLower} ${descLower} ${site.category.toLowerCase()} ${siteState} ${keywords.join(" ")}`;

      let score = 0;
      const fullQuery = `${query} ${contextText}`.toLowerCase();

      for (const kw of keywords) {
        if (fullQuery.includes(kw)) {
          score += kw.includes(" ") ? 18 : 10;
        }
      }

      for (const tok of queryTokens) {
        if (keywords.some((kw) => kw.includes(tok))) score += 5;
        if (nameLower.includes(tok)) score += 6;
        if (descLower.includes(tok)) score += 2;
        if (haystack.includes(tok)) score += 1;
      }

      if (stateFilter) {
        if (siteState === stateFilter) score += 15;
        else if (site.scope === "state" && siteState !== stateFilter) score -= 28;
      }
      if (cityFilter && haystack.includes(cityFilter)) {
        score += 12;
      }

      return {
        ...site,
        verificationSource: "curated_db",
        verifiedLive: false,
        relevanceScore: Math.max(0, score)
      };
    })
    .filter((item) => item.relevanceScore > 0)
    .sort((a, b) => b.relevanceScore - a.relevanceScore);

  if (scored.length === 0) {
    return sites
      .filter((s) => s.id === "services-india" || s.id === "myscheme" || s.id === "igod-directory")
      .map((s) => ({
        ...s,
        verificationSource: "curated_db",
        verifiedLive: false,
        relevanceScore: 1
      }));
  }

  return scored.slice(0, limit);
}

export async function checkOfficialUrlReachable(url, fetchImpl = globalThis.fetch, timeoutMs = 2800) {
  if (!isOfficialIndianGovUrl(url) || typeof fetchImpl !== "function") return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: "HEAD", redirect: "follow", signal: controller.signal });
    if (res && (res.ok || (res.status >= 300 && res.status < 405))) {
      return isOfficialIndianGovUrl(res.url || url);
    }
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function queryOfficialDirectories({ query, context = {}, fetchImpl = globalThis.fetch, timeoutMs = 3000 } = {}) {
  if (typeof fetchImpl !== "function" || !query) return [];
  const searchTerm = `${query} ${context?.state || ""}`.trim();
  const endpoints = [
    {
      source: "official_directory",
      url: `https://services.india.gov.in/service/search?kw=${encodeURIComponent(searchTerm)}`
    },
    {
      source: "official_directory",
      url: `https://igod.gov.in/search?search_term=${encodeURIComponent(searchTerm)}`
    }
  ];

  const discovered = [];
  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(endpoint.url, { method: "GET", signal: controller.signal });
      if (!res?.ok) continue;
      const html = await res.text();
      const links = extractOfficialLinksFromHtml(html);
      for (const link of links) {
        const queryTokens = tokenize(`${query} ${context?.state || ""}`);
        const labelLower = (link.label || "").toLowerCase();
        const labelBoost = queryTokens.reduce((acc, t) => (labelLower.includes(t) ? acc + 6 : acc), 0);
        discovered.push({
          id: `dir-${link.domain.replace(/[^a-z0-9]/gi, "-")}`,
          name: link.label || link.domain,
          url: link.url,
          domain: link.domain,
          scope: "verified_directory",
          state: context?.state || "India",
          category: "Official Directory Match",
          description: `Discovered via official Government directory (${new URL(endpoint.url).hostname}).`,
          verificationSource: endpoint.source,
          verifiedLive: true,
          relevanceScore: 24 + labelBoost
        });
      }
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  return discovered;
}

export function extractOfficialLinksFromHtml(html) {
  if (!html || typeof html !== "string") return [];
  const matches = [];
  const anchorRegex = /<a\b[^>]*href=["'](https:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  const seen = new Set();
  while ((match = anchorRegex.exec(html)) !== null && matches.length < 8) {
    const rawUrl = match[1].trim();
    if (!isOfficialIndianGovUrl(rawUrl)) continue;
    const parsed = new URL(rawUrl);
    if (parsed.hostname === "services.india.gov.in" || parsed.hostname === "igod.gov.in") continue;
    const originUrl = `${parsed.protocol}//${parsed.hostname}/`;
    if (seen.has(originUrl)) continue;
    seen.add(originUrl);
    const label = match[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 90);
    if (label.length < 3) continue;
    matches.push({ url: originUrl, domain: parsed.hostname.toLowerCase(), label });
  }
  return matches;
}

export async function findAndVerifyOfficialSites({
  sitesDb,
  query,
  context = {},
  modelProvider = null,
  fetchImpl = globalThis.fetch,
  verifyLive = true,
  limit = 5
}) {
  const localMatches = searchCuratedDatabase(sitesDb, { query, context, limit: 8 });
  const directoryMatches = verifyLive
    ? await queryOfficialDirectories({ query, context, fetchImpl }).catch(() => [])
    : [];

  const mergedByOrigin = new Map();
  for (const site of [...localMatches, ...directoryMatches]) {
    if (!isOfficialIndianGovUrl(site.url)) continue;
    const origin = extractHostname(site.url);
    if (!mergedByOrigin.has(origin)) {
      mergedByOrigin.set(origin, { ...site });
    } else {
      const existing = mergedByOrigin.get(origin);
      existing.relevanceScore = Math.max(existing.relevanceScore, site.relevanceScore);
      if (site.verifiedLive) existing.verifiedLive = true;
    }
  }

  let candidates = Array.from(mergedByOrigin.values());

  if (modelProvider && candidates.length > 0) {
    try {
      const rankings = await modelProvider.rankOfficialSites({ query, context, candidates });
      const rankMap = new Map((rankings || []).map((r) => [r.id, r]));
      candidates = candidates.map((c) => {
        const ranked = rankMap.get(c.id);
        return ranked
          ? {
              ...c,
              relevanceScore: Number(ranked.relevanceScore) || c.relevanceScore,
              reason: ranked.reason || c.reason
            }
          : c;
      });
    } catch {
      // Keep local/directory ranking if model ranking fails
    }
  }

  candidates.sort((a, b) => b.relevanceScore - a.relevanceScore);
  const top = candidates.slice(0, limit);

  if (verifyLive) {
    await Promise.all(
      top.map(async (site) => {
        if (!site.verifiedLive) {
          site.verifiedLive = await checkOfficialUrlReachable(site.url, fetchImpl);
        }
      })
    );
  }

  return top;
}
