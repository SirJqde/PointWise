import assert from "node:assert/strict";
import test from "node:test";
import {
  findAndVerifyOfficialSites,
  isOfficialIndianGovUrl,
  searchCuratedDatabase
} from "../extension/src/core/site-verifier.js";
import { readJson } from "./test-helpers.mjs";

const sitesDb = readJson("extension/src/data/gov-sites-db.json");

test("isOfficialIndianGovUrl accepts official gov.in/nic.in HTTPS URLs and blocks lookalikes", () => {
  assert.equal(isOfficialIndianGovUrl("https://sevasindhuservices.karnataka.gov.in/"), true);
  assert.equal(isOfficialIndianGovUrl("https://edistrict.delhigovt.nic.in/"), true);
  assert.equal(isOfficialIndianGovUrl("http://sevasindhu.karnataka.gov.in/"), false);
  assert.equal(isOfficialIndianGovUrl("https://bmtcbuspass-apply.com/"), false);
  assert.equal(isOfficialIndianGovUrl("https://sevasindhu.gov.in.scam.org/"), false);
  assert.equal(isOfficialIndianGovUrl("https://gov.in.fake.in/"), false);
});

test("searchCuratedDatabase resolves BMTC bus pass query to Seva Sindhu and MyBMTC", () => {
  const results = searchCuratedDatabase(sitesDb, {
    query: "i want to apply for a bmtc bus pass"
  });
  assert.ok(results.length >= 2);
  const topIds = results.slice(0, 3).map((r) => r.id);
  assert.ok(topIds.includes("sevasindhu-services-ka"));
  assert.ok(topIds.includes("mybmtc-ka"));
});

test("searchCuratedDatabase prioritizes state-matched portals when state context is supplied", () => {
  const results = searchCuratedDatabase(sitesDb, {
    query: "bus pass apply",
    context: { state: "Delhi" }
  });
  assert.equal(results[0].id, "dtc-delhi");
});

test("findAndVerifyOfficialSites merges official directory links and strips untrusted domains", async () => {
  const mockFetch = async (url) => {
    if (String(url).includes("services.india.gov.in/service/search")) {
      return {
        ok: true,
        url,
        text: async () => `
          <a href="https://ksrtc.karnataka.gov.in/student-pass">KSRTC Student Pass Portal</a>
          <a href="https://scam-bus-pass.com/apply">Fake Bus Pass Site</a>
        `
      };
    }
    return { ok: true, status: 200, url };
  };

  const results = await findAndVerifyOfficialSites({
    sitesDb,
    query: "bmtc bus pass",
    context: { state: "Karnataka" },
    fetchImpl: mockFetch,
    verifyLive: true,
    limit: 5
  });

  assert.ok(results.some((r) => r.domain === "sevasindhuservices.karnataka.gov.in"));
  assert.ok(results.some((r) => r.domain === "ksrtc.karnataka.gov.in"));
  assert.ok(!results.some((r) => r.domain.includes("scam-bus-pass.com")));
  assert.ok(results.every((r) => r.verifiedLive === true));
});
