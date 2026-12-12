import { readFile, writeFile } from "node:fs/promises";
import { createModelProvider } from "../../extension/src/model/model-registry.js";
import { processLmStudioInference } from "../../extension/src/model/lm-studio-adapter.js";
import { LmStudioTransport } from "../../extension/src/model/lm-studio-transport.js";

// The training checkout keeps these existing source fixtures and scorer outside
// the production extension. This runner never reads or writes the training set.
const { generate } = await import("../../ai-ml/dataset/generate.mjs");
const { score } = await import("../../ai-ml/evaluation/score.mjs");
const dataset = generate().filter(({ split }) => split === "test");
const exported = (await readFile(new URL("../../ai-ml/data/test.jsonl", import.meta.url), "utf8")).trimEnd().split("\n");
if (dataset.length !== exported.length || dataset.some(({ row }, index) => JSON.stringify(row) !== exported[index])) {
  throw new Error("The existing held-out split differs from its source fixtures.");
}
const select = (task, kind) => dataset.find((row) => row.task === task && (!kind || row.kind === kind));
const samples = process.argv.includes("--all") ? dataset : [
  select("assess_query", "specified"), select("assess_query", "state-missing"),
  select("rank_sites"), select("action_plan"),
  ...["open", "missing", "disabled", "recovery", "otp", "complete"].map((kind) => select("next_action", kind))
].filter(Boolean);
const providerMethods = {
  assess_query: "assessQuery", rank_sites: "rankOfficialSites", action_plan: "createActionPlan", next_action: "decideNextAction"
};

const model = process.env.PW_MODEL || "";
const report = { requestedModel: model || "Gemma 4 E4B discovery", split: "ai-ml/data/test.jsonl", cases: [] };
let transport;
let attempts;
const provider = await createModelProvider({
  provider: "lm-studio",
  lmStudioBaseUrl: process.env.PW_LM_URL,
  lmStudioModelId: model,
  lmStudioApiKey: process.env.PW_LM_TOKEN,
  lmStudioMaxTokens: process.env.PW_MAX_TOKENS,
  lmStudioContextTokens: process.env.PW_CONTEXT_TOKENS
}, {
  lmStudioInfer: async (request, signal) => {
    transport ??= new LmStudioTransport(request.config);
    try {
      const data = await processLmStudioInference(transport, request, signal, (event) => attempts.push(event));
      report.resolvedModel = transport.health?.id;
      return { requestId: request.requestId, ok: true, data };
    } catch (error) {
      return { requestId: request.requestId, ok: false, code: error.code, error: error.message };
    }
  }
});

for (const { id, task, kind, input, output } of samples) {
  attempts = [];
  const entry = { id, task, kind, attempts };
  const started = performance.now();
  try {
    const result = await provider[providerMethods[task]](input);
    entry.normalized = task === "rank_sites" ? { rankings: result } : result;
  } catch (error) {
    entry.error = error.code || error.message;
  }
  entry.latencyMs = Math.round(performance.now() - started);
  const example = {
    task, input,
    expected: {
      ...output,
      topId: output.rankings?.[0]?.id,
      minSteps: 3,
      maxSteps: 7
    }
  };
  entry.firstAttempt = score(example, attempts[0]?.raw || "").checks;
  entry.accepted = score(example, JSON.stringify(entry.normalized) || "").checks;
  report.cases.push(entry);
  console.log(JSON.stringify({ id, kind, latencyMs: entry.latencyMs, attempts: attempts.length,
    firstAttempt: entry.firstAttempt, accepted: entry.accepted, error: entry.error }));
}

const count = (rows, predicate) => `${rows.filter(predicate).length}/${rows.length}`;
const navigation = report.cases.filter(({ task }) => task === "next_action");
const timings = report.cases.map(({ latencyMs }) => latencyMs).sort((a, b) => a - b);
report.metrics = {
  strictFirstResponseSchema: count(report.cases, ({ firstAttempt }) => firstAttempt.schema),
  validatedNormalizedResponses: count(report.cases, ({ normalized }) => Boolean(normalized)),
  exactNavigationTargets: count(navigation, ({ accepted }) => accepted.target),
  exactNavigationStatus: count(navigation, ({ accepted }) => accepted.status),
  correctedAndAccepted: count(report.cases, ({ attempts }) => attempts.length > 1 && Boolean(attempts.at(-1)?.value)),
  medianMs: (timings[Math.floor((timings.length - 1) / 2)] + timings[Math.floor(timings.length / 2)]) / 2,
  maximumMs: timings.at(-1)
};
const outputPath = process.argv.slice(2).find((arg) => arg !== "--all");
if (outputPath) await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ model: report.resolvedModel, ...report.metrics }, null, 2));
