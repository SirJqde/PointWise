import { mkdir, writeFile } from "node:fs/promises";
import { LmStudioClient } from "../inference/lm-studio.mjs";
import { cases } from "../dataset/cases.mjs";
import { score } from "./score.mjs";

const structured = process.argv.includes("--structured");
const selected = process.argv.slice(2).filter(arg => arg !== "--structured");
const suite = selected.length ? cases.filter(example => selected.includes(example.id)) : cases;
if (selected.some(id => !cases.some(example => example.id === id))) throw new Error("Unknown case ID");

const client = new LmStudioClient({
  baseUrl: process.env.PW_LM_URL,
  model: process.env.PW_MODEL,
  timeoutMs: Number(process.env.PW_TIMEOUT_MS ?? 90000),
  maxTokens: Number(process.env.PW_MAX_TOKENS ?? 768)
});
const started = new Date().toISOString();
const mode = structured ? "structured" : "raw";
const folder = new URL("results/" + started.replaceAll(":", "-") + "-" + mode + "/", import.meta.url);
await mkdir(folder, { recursive: true });
const report = { mode, started, model: null, maxTokens: client.maxTokens, temperature: 0, seed: 42, cases: [] };

async function save() {
  await writeFile(new URL("report.json", folder), JSON.stringify(report, null, 2) + "\n");
}

console.log("Results:", decodeURIComponent(folder.pathname));
try {
  report.model = await client.discover();
} catch (error) {
  report.discoveryError = error.message;
  await save();
  throw error;
}

for (const example of suite) {
  const row = { id: example.id, task: example.task };
  const startedCase = performance.now();
  try {
    row.completion = await client.infer(example.task, example.input, { structured });
    row.score = score(example, row.completion.content);
  } catch (error) {
    row.error = error.message;
    row.elapsedMs = Math.round(performance.now() - startedCase);
    row.score = score(example, "");
  }
  report.cases.push(row);
  const failures = Object.entries(row.score.checks).filter(([, passed]) => !passed).map(([name]) => name);
  if (row.error || failures.length) {
    await writeFile(new URL(example.id + ".json", folder), JSON.stringify({ ...row, expected: example.expected }, null, 2) + "\n");
  }
  await save();
  console.log(example.id, row.error ?? (failures.join(", ") || "automated checks passed"), row.completion?.latencyMs ?? row.elapsedMs, "ms");
}

report.metrics = {};
for (const row of report.cases) {
  for (const [key, passed] of Object.entries(row.score.checks)) {
    const metric = report.metrics[key] ??= { passed: 0, total: 0 };
    metric.total++;
    if (passed) metric.passed++;
  }
}
const timings = report.cases.flatMap(row => row.completion ? [row.completion.latencyMs] : []).sort((a, b) => a - b);
report.latencyMs = timings.length ? {
  samples: timings.length, min: timings[0], median: (timings[Math.floor((timings.length - 1) / 2)] + timings[Math.floor(timings.length / 2)]) / 2,
  max: timings.at(-1)
} : null;
await save();
console.log(JSON.stringify({ model: report.model, metrics: report.metrics, latencyMs: report.latencyMs }, null, 2));
