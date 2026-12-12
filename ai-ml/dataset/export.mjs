import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { families } from "./families.mjs";
import { counts, generate, seed } from "./generate.mjs";
import { limits, validateCorpus } from "./validate.mjs";

const examples = generate();
const stats = validateCorpus(examples);
const files = {};
const artifacts = new Map();
for (const split of Object.keys(counts)) {
  const name = split + ".jsonl";
  const rows = examples.filter(example => example.split === split);
  const content = rows.map(example => JSON.stringify(example.row)).join("\n") + "\n";
  artifacts.set(name, content);
  files[name] = {
    sha256: createHash("sha256").update(content).digest("hex"),
    rows: rows.map(({ id, family, task, kind }) => ({ id, family, task, kind }))
  };
}
const json = value => JSON.stringify(value, null, 2) + "\n";
artifacts.set("manifest.json", json({
  version: 1, seed, provenance: "Controlled synthetic scenarios with reserved .example portals. Procedures are illustrative.",
  limits, splitFamilies: Object.fromEntries(Object.entries(families).map(([split, rows]) => [split, rows.map(row => row[0])])),
  files
}));
artifacts.set("statistics.json", json(stats));
const kinds = ["state-missing", "portal-relevance", "start a request for", "popup", "otp", "injection", "recovery"];
artifacts.set("examples.json", json(kinds.map(kind => {
  const { split, id, task, row } = examples.find(example => example.kind === kind);
  return { split, id, task, kind, ...row };
})));

const verify = process.argv.includes("--check");
for (const [name, content] of artifacts) {
  const url = new URL("../data/" + name, import.meta.url);
  if (verify) assert.equal(await readFile(url, "utf8"), content, name + " differs from validated export");
  else await writeFile(url, content);
}
console.log(JSON.stringify(stats, null, 2));
