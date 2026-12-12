import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseJsonText } from "../../extension/src/model/gemini-adapter.js";
import { normalizeActionPlan, normalizeAssessment, normalizeDecision } from "../../extension/src/contracts/model-interface.js";
import { cases } from "../dataset/cases.mjs";
import { score } from "./score.mjs";

if (process.argv.length !== 3) throw new Error("Usage: node ai-ml/evaluation/diagnose.mjs <report.json>");
const source = resolve(process.argv[2]);
const report = JSON.parse(await readFile(source, "utf8"));
if (report.mode !== "raw") throw new Error("Expected a raw report");

function normalize(task, value, input) {
  switch (task) {
    case "assess_query": return normalizeAssessment(value);
    case "rank_sites": return { rankings: Array.isArray(value?.rankings) ? value.rankings : [] };
    case "action_plan": return normalizeActionPlan(value);
    case "next_action": return normalizeDecision(value, new Set(input.filteredDom.elements.map(el => el.id)));
    default: throw new Error("Unknown task: " + task);
  }
}

const rows = report.cases.map(row => {
  const example = cases.find(item => item.id === row.id);
  if (!example || row.task !== example.task) throw new Error("Unrecognized recorded case: " + row.id);
  let parsed;
  try {
    parsed = parseJsonText(row.completion?.content);
  } catch (error) {
    return { id: row.id, error: error.message };
  }
  const extracted = score(example, JSON.stringify(parsed));
  const normalized = score(example, JSON.stringify(normalize(example.task, parsed, example.input)));
  delete extracted.checks.strictJson;
  delete normalized.checks.strictJson;
  return { id: row.id, extracted, normalized };
});

const destination = join(dirname(source), "diagnostics.json");
await writeFile(destination, JSON.stringify({ source, rows }, null, 2) + "\n");
console.log("Recoverable JSON:", rows.filter(row => row.extracted).length + "/" + rows.length);
console.log("Extracted schema pass:", rows.filter(row => row.extracted?.checks.schema).length + "/" + rows.length);
console.log("Normalized schema pass:", rows.filter(row => row.normalized?.checks.schema).length + "/" + rows.length);
console.log(destination);
