// ============================================================
// PointWise — 3-Layer Domain Trust Pipeline
// Layer A: Hard blocklist (URLhaus/OpenPhish), HTTPS/punycode/typosquat
// Layer B: Offline fast-path (site_catalog.json, official TLDs, Tranco 50K)
// Layer C: Unknown domains (Safe Browsing, RDAP age, Open PageRank, cached)
// ============================================================

import siteCatalogJson from "./site_catalog.json";
import trancoJson from "./tranco_top50k.json";

export type TrustVerdict =
  | "VERIFIED_OFFICIAL"
  | "ESTABLISHED"
  | "UNVERIFIED"
  | "CAUTION_NEW_DOMAIN"
  | "BLOCKED";

export interface SiteCatalogEntry {
  domain: string;
  url: string;
  title: string;
  category: string;
  trust_tier: "VERIFIED_OFFICIAL" | "ESTABLISHED";
  tags: string[];
  embedding_scale?: number;
  embedding: number[];
}

export interface SiteTrustResult {
  url: string;
  domain: string;
  hostname: string;
  verdict: TrustVerdict;
  reason: string;
  layer: "A" | "B" | "C";
  domainAgeDays: number | null;
  pageRank: number | null;
  cached?: boolean;
}

export interface VerifyDomainOptions {
  /** Override stored blocklist for deterministic testing */
  blocklistOverride?: Set<string>;
  /** Override GSB API key (reads chrome.storage.local["pw_gsb_api_key"] by default) */
  gsbApiKey?: string;
  /** Override Open PageRank API key (reads chrome.storage.local["pw_opr_api_key"] by default) */
  oprApiKey?: string;
  /** Skip storage cache reads/writes */
  bypassCache?: boolean;
  /** Skip online lookups (Layer A, Layer B, and cache only) */
  offlineOnly?: boolean;
}

interface CachedTrustEntry {
  domain: string;
  verdict: TrustVerdict;
  domainAgeDays: number | null;
  pageRank: number | null;
  checkedAt: number;
}

export const BLOCKLIST_STORAGE_KEY = "pw_threat_blocklist";
export const TRUST_CACHE_STORAGE_KEY = "pw_domain_trust_cache";
const TRUST_CACHE_TTL_MS = 10 * 24 * 60 * 60 * 1000; // 10 days
const MAX_BLOCKLIST_HOSTS = 25_000;

const URLHAUS_FEED_URL = "https://urlhaus.abuse.ch/downloads/text_online/";
const OPENPHISH_FEED_URL = "https://openphish.com/feed.txt";
const RDAP_BASE_URL = "https://rdap.org/domain/";
const OPEN_PAGERANK_URL = "https://openpagerank.com/api/v1.0/getPageRank";
const SAFE_BROWSING_URL = "https://safebrowsing.googleapis.com/v4/threatMatches:find";

const MULTI_PART_SUFFIXES = new Set([
  "gov.in", "nic.in", "ac.in", "edu.in", "co.in", "org.in", "net.in", "res.in", "gen.in", "ind.in",
  "gov.uk", "co.uk", "org.uk", "ac.uk", "me.uk", "net.uk",
  "com.au", "gov.au", "org.au", "edu.au", "net.au",
  "gc.ca", "co.jp", "or.jp", "ne.jp", "ac.jp",
  "com.br", "gov.br", "com.sg", "gov.sg", "edu.sg",
  "co.nz", "govt.nz", "co.za", "gov.za", "ac.za", "com.mx", "gob.mx",
  "ac.kr", "co.kr", "or.kr", "ac.id", "edu.ph", "edu.gm", "edu.cn", "gov.cn", "edu.vn", "edu.pl",
]);

const OFFICIAL_TLD_PATTERNS: RegExp[] = [
  /\.gov$/,
  /\.gov\.\w{2}$/,
  /\.nic\.in$/,
  /\.gc\.ca$/,
  /\.gouv\.fr$/,
  /\.govt\.nz$/,
  /\.gob\.\w{2}$/,
  /\.edu(\.\w{2})?$/,
  /\.ac\.\w{2}$/,
];

// Build offline lookup structures once at module load (<1 ms lookups)
const CATALOG_ENTRIES = siteCatalogJson as SiteCatalogEntry[];
const CATALOG_BY_DOMAIN = new Map<string, SiteCatalogEntry>();
const CATALOG_ETLD_SET = new Set<string>();
const CATALOG_ETLD_LIST: string[] = [];

for (const entry of CATALOG_ENTRIES) {
  const host = entry.domain.toLowerCase().replace(/^www\./, "");
  const etld = extractETLDPlusOne(host);
  if (!CATALOG_BY_DOMAIN.has(host)) CATALOG_BY_DOMAIN.set(host, entry);
  if (!MULTI_PART_SUFFIXES.has(etld)) {
    if (!CATALOG_BY_DOMAIN.has(etld)) CATALOG_BY_DOMAIN.set(etld, entry);
    if (!CATALOG_ETLD_SET.has(etld)) {
      CATALOG_ETLD_SET.add(etld);
      CATALOG_ETLD_LIST.push(etld);
    }
  }
}

const TRANCO_SET = new Set<string>(
  (trancoJson as string[]).map((d) => d.toLowerCase().replace(/^www\./, ""))
);

let memoryBlocklist: Set<string> | null = null;

// ── Public Helpers ────────────────────────────────────────────

export function extractETLDPlusOne(hostname: string): string {
  const clean = hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  const parts = clean.split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const lastTwo = parts.slice(-2).join(".");
  if (MULTI_PART_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        (curr[j - 1] ?? 0) + 1,
        (prev[j] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost
      );
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[b.length] ?? 0;
}

function isOfficialSuffix(hostname: string): boolean {
  return OFFICIAL_TLD_PATTERNS.some((re) => re.test(hostname));
}

function isIpLiteral(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":");
}

async function readStorage<T>(key: string): Promise<T | undefined> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return undefined;
  return new Promise((resolve) => {
    chrome.storage.local.get(key, (items) => {
      resolve(items?.[key] as T | undefined);
    });
  });
}

async function writeStorage(key: string, value: unknown): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  return new Promise((resolve) => {
    chrome.storage.local.set({ [key]: value }, () => resolve());
  });
}

async function loadBlocklistSet(): Promise<Set<string>> {
  if (memoryBlocklist) return memoryBlocklist;
  const stored = await readStorage<{ hosts?: string[] }>(BLOCKLIST_STORAGE_KEY);
  memoryBlocklist = new Set((stored?.hosts ?? []).map((h) => h.toLowerCase()));
  return memoryBlocklist;
}

/**
 * Fetches URLhaus and OpenPhish feeds and stores a hostname Set in chrome.storage.local.
 * Intended to run every 24h via chrome.alarms in the service worker.
 */
export async function syncBlocklists(): Promise<{ count: number; updatedAt: number }> {
  const hosts = new Set<string>();

  const results = await Promise.allSettled([
    fetch(URLHAUS_FEED_URL, { signal: AbortSignal.timeout(12_000) }),
    fetch(OPENPHISH_FEED_URL, { signal: AbortSignal.timeout(12_000) }),
  ]);

  for (const res of results) {
    if (res.status !== "fulfilled" || !res.value.ok) continue;
    const text = await res.value.text();
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      try {
        const parsed = new URL(line);
        const h = parsed.hostname.toLowerCase().replace(/^www\./, "");
        if (h && h.includes(".")) {
          hosts.add(h);
          if (hosts.size >= MAX_BLOCKLIST_HOSTS) break;
        }
      } catch {
        // Ignore malformed feed lines
      }
    }
    if (hosts.size >= MAX_BLOCKLIST_HOSTS) break;
  }

  const updatedAt = Date.now();
  if (hosts.size > 0) {
    memoryBlocklist = hosts;
    await writeStorage(BLOCKLIST_STORAGE_KEY, {
      hosts: Array.from(hosts),
      updatedAt,
    });
  }

  return { count: hosts.size, updatedAt };
}

function findTyposquatMatch(etldPlusOne: string, hostname: string): string | null {
  if (CATALOG_BY_DOMAIN.has(etldPlusOne) || CATALOG_BY_DOMAIN.has(hostname)) {
    return null;
  }
  if (isOfficialSuffix(hostname) || TRANCO_SET.has(etldPlusOne) || TRANCO_SET.has(hostname)) {
    return null;
  }
  const inputLabel = etldPlusOne.split(".")[0] ?? "";
  if (inputLabel.length < 4) return null;
  for (const catDomain of CATALOG_ETLD_LIST) {
    const catLabel = catDomain.split(".")[0] ?? "";
    if (catLabel.length < 4) continue;
    const dist = levenshteinDistance(etldPlusOne, catDomain);
    if (dist > 0 && dist <= 2) {
      return catDomain;
    }
  }
  return null;
}

// ── Layer C Network Helpers ───────────────────────────────────

async function checkSafeBrowsing(url: string, apiKey?: string): Promise<boolean> {
  const key = apiKey?.trim() || (await readStorage<string>("pw_gsb_api_key"))?.trim();
  if (!key) return false;
  try {
    const res = await fetch(`${SAFE_BROWSING_URL}?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client: { clientId: "pointwise", clientVersion: "0.2.0" },
        threatInfo: {
          threatTypes: ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE", "POTENTIALLY_HARMFUL_APPLICATION"],
          platformTypes: ["ANY_PLATFORM"],
          threatEntryTypes: ["URL"],
          threatEntries: [{ url }],
        },
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { matches?: unknown[] };
    return Array.isArray(data.matches) && data.matches.length > 0;
  } catch {
    return false;
  }
}

async function fetchRdapAgeDays(etldPlusOne: string): Promise<number | null> {
  try {
    const res = await fetch(`${RDAP_BASE_URL}${encodeURIComponent(etldPlusOne)}`, {
      headers: { Accept: "application/rdap+json, application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      events?: { eventAction?: string; eventDate?: string }[];
    };
    const regEvent = (data.events ?? []).find(
      (ev) => ev.eventAction === "registration" && typeof ev.eventDate === "string"
    );
    if (!regEvent?.eventDate) return null;
    const regMs = Date.parse(regEvent.eventDate);
    if (Number.isNaN(regMs)) return null;
    return Math.max(0, Math.floor((Date.now() - regMs) / (24 * 60 * 60 * 1000)));
  } catch {
    return null;
  }
}

export async function fetchOpenPageRanks(
  domains: string[],
  apiKeyOverride?: string
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const key = apiKeyOverride?.trim() || (await readStorage<string>("pw_opr_api_key"))?.trim();
  if (!key || domains.length === 0) return out;

  try {
    const params = new URLSearchParams();
    for (const d of domains.slice(0, 100)) {
      params.append("domains[]", d);
    }
    const res = await fetch(`${OPEN_PAGERANK_URL}?${params.toString()}`, {
      headers: { "API-OPR": key },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return out;
    const data = (await res.json()) as {
      response?: { domain?: string; page_rank_decimal?: number }[];
    };
    for (const item of data.response ?? []) {
      if (item.domain && typeof item.page_rank_decimal === "number") {
        out.set(item.domain.toLowerCase(), item.page_rank_decimal);
      }
    }
  } catch {
    // Graceful fallback when Open PageRank is unavailable
  }
  return out;
}

// ── Main 3-Layer Verification Entry Point ─────────────────────

export async function verifyDomain(
  urlOrDomain: string,
  options: VerifyDomainOptions = {}
): Promise<SiteTrustResult> {
  const rawInput = urlOrDomain.trim();
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawInput);
  const candidateUrl = hasScheme ? rawInput : `https://${rawInput}`;

  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return {
      url: rawInput,
      domain: "",
      hostname: "",
      verdict: "BLOCKED",
      reason: "Invalid URL format.",
      layer: "A",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  const cleanHost = hostname.replace(/^www\./, "");
  const etld = extractETLDPlusOne(cleanHost);

  // ── Layer A: Hard Blocklist & URL Red Flags -> BLOCKED ──────
  if (parsed.protocol !== "https:") {
    return {
      url: parsed.href,
      domain: etld,
      hostname,
      verdict: "BLOCKED",
      reason: "Insecure non-HTTPS URL blocked.",
      layer: "A",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      url: parsed.href,
      domain: etld,
      hostname,
      verdict: "BLOCKED",
      reason: "URL containing embedded credentials blocked.",
      layer: "A",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  if (!hostname.includes(".") || isIpLiteral(hostname)) {
    return {
      url: parsed.href,
      domain: etld,
      hostname,
      verdict: "BLOCKED",
      reason: "IP literal or malformed hostname blocked.",
      layer: "A",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  if (
    hostname.split(".").some((label) => label.startsWith("xn--")) ||
    /[^\x00-\x7f]/.test(rawInput.split("/")[2] ?? "")
  ) {
    return {
      url: parsed.href,
      domain: etld,
      hostname,
      verdict: "BLOCKED",
      reason: "Punycode / IDN homograph domain blocked.",
      layer: "A",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  const blocklist = options.blocklistOverride ?? (await loadBlocklistSet());
  if (blocklist.has(hostname) || blocklist.has(cleanHost) || blocklist.has(etld)) {
    return {
      url: parsed.href,
      domain: etld,
      hostname,
      verdict: "BLOCKED",
      reason: "Domain matched phishing/malware blocklist (URLhaus / OpenPhish).",
      layer: "A",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  const lookalikeTarget = findTyposquatMatch(etld, cleanHost);
  if (lookalikeTarget) {
    return {
      url: parsed.href,
      domain: etld,
      hostname,
      verdict: "BLOCKED",
      reason: `Possible typosquat lookalike of verified domain "${lookalikeTarget}".`,
      layer: "A",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  // ── Layer B: Official & Popularity Fast Path (Offline <1ms) ─
  const catalogMatch = CATALOG_BY_DOMAIN.get(cleanHost) ?? CATALOG_BY_DOMAIN.get(etld);
  if (catalogMatch?.trust_tier === "VERIFIED_OFFICIAL" || isOfficialSuffix(hostname)) {
    return {
      url: parsed.href,
      domain: etld,
      hostname,
      verdict: "VERIFIED_OFFICIAL",
      reason: catalogMatch
        ? `Matched official catalog (${catalogMatch.title}).`
        : "Official government/education domain suffix.",
      layer: "B",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  if (catalogMatch || TRANCO_SET.has(etld) || TRANCO_SET.has(cleanHost)) {
    return {
      url: parsed.href,
      domain: etld,
      hostname,
      verdict: "ESTABLISHED",
      reason: catalogMatch
        ? `Matched established catalog (${catalogMatch.title}).`
        : "Listed in Tranco Top 50K reputable domains.",
      layer: "B",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  // Optional live Google Safe Browsing check for unknown domains
  if (!options.offlineOnly && (await checkSafeBrowsing(parsed.href, options.gsbApiKey))) {
    return {
      url: parsed.href,
      domain: etld,
      hostname,
      verdict: "BLOCKED",
      reason: "Flagged by Google Safe Browsing.",
      layer: "A",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  // ── Layer C: Unknown Domains Only (Online + 10-day Cache) ───
  if (!options.bypassCache) {
    const cache = await readStorage<Record<string, CachedTrustEntry>>(TRUST_CACHE_STORAGE_KEY);
    const cached = cache?.[etld];
    if (cached && Date.now() - cached.checkedAt < TRUST_CACHE_TTL_MS) {
      return {
        url: parsed.href,
        domain: etld,
        hostname,
        verdict: cached.verdict,
        reason: `Cached verification (${cached.verdict}).`,
        layer: "C",
        domainAgeDays: cached.domainAgeDays,
        pageRank: cached.pageRank,
        cached: true,
      };
    }
  }

  if (options.offlineOnly) {
    return {
      url: parsed.href,
      domain: etld,
      hostname,
      verdict: "UNVERIFIED",
      reason: "Offline safety check passed; domain not in local verified lists.",
      layer: "C",
      domainAgeDays: null,
      pageRank: null,
    };
  }

  const [domainAgeDays, rankMap] = await Promise.all([
    fetchRdapAgeDays(etld),
    fetchOpenPageRanks([etld], options.oprApiKey),
  ]);
  const pageRank = rankMap.get(etld) ?? null;

  let verdict: TrustVerdict;
  let reason: string;

  if (
    (domainAgeDays !== null && domainAgeDays < 90) ||
    (domainAgeDays === null && pageRank !== null && pageRank < 2.0)
  ) {
    verdict = "CAUTION_NEW_DOMAIN";
    reason =
      domainAgeDays !== null
        ? `Newly registered domain (${domainAgeDays} days old).`
        : `Unverified domain with low PageRank (${pageRank}).`;
  } else if (domainAgeDays !== null && domainAgeDays >= 365 && pageRank !== null && pageRank >= 3.0) {
    verdict = "ESTABLISHED";
    reason = `Established domain (${domainAgeDays} days old, PageRank ${pageRank}).`;
  } else {
    verdict = "UNVERIFIED";
    reason =
      domainAgeDays !== null
        ? `Domain registered ${domainAgeDays} days ago; not in verified catalog.`
        : "Unknown domain; RDAP registration details unavailable.";
  }

  if (!options.bypassCache) {
    const cache = (await readStorage<Record<string, CachedTrustEntry>>(TRUST_CACHE_STORAGE_KEY)) ?? {};
    cache[etld] = {
      domain: etld,
      verdict,
      domainAgeDays,
      pageRank,
      checkedAt: Date.now(),
    };
    await writeStorage(TRUST_CACHE_STORAGE_KEY, cache);
  }

  return {
    url: parsed.href,
    domain: etld,
    hostname,
    verdict,
    reason,
    layer: "C",
    domainAgeDays,
    pageRank,
  };
}

export function getCatalogEntries(): readonly SiteCatalogEntry[] {
  return CATALOG_ENTRIES;
}

export function getTrancoCount(): number {
  return TRANCO_SET.size;
}
