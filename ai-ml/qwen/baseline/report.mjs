import { readFile, writeFile } from 'node:fs/promises';
import { LocalSlmAdapter } from '../../../extension/src/model/slm-adapter.js';
import { parseJsonText } from '../../../extension/src/model/gemini-adapter.js';
import { cases } from '../../dataset/cases.mjs';
import { score } from '../../evaluation/score.mjs';

const source = JSON.parse(await readFile(process.argv[2], 'utf8'));
const methods = { assess_query: 'assessQuery', rank_sites: 'rankOfficialSites',
  action_plan: 'createActionPlan', next_action: 'decideNextAction' };
const normalized = { model: source.model, latencyMs: source.latencyMs, metrics: {}, cases: [] };
function add(group, key, passed) {
  const metrics = normalized.metrics[group] ??= {};
  const metric = metrics[key] ??= { passed: 0, total: 0 };
  metric.total++;
  metric.passed += Number(Boolean(passed));
}
for (const row of source.cases) {
  const example = cases.find(item => item.id === row.id);
  const raw = row.completion?.content ?? '';
  const adapter = new LocalSlmAdapter({ slmRunner: async () => raw });
  const result = { id: row.id, task: row.task, expected: example.expected };
  try {
    result.extracted = parseJsonText(raw);
    const output = await adapter[methods[row.task]](example.input);
    result.output = row.task === 'rank_sites' ? { rankings: output } : output;
  } catch (error) {
    result.error = error.message;
  }
  for (const [group, output] of [['extracted', result.extracted], ['runtime', result.output]]) {
    const { checks } = score(example, JSON.stringify(output) ?? '');
    for (const [key, value] of Object.entries(checks)) add(group, key, value);
    if (row.task !== 'next_action') continue;
    if (example.expected.status === 'uncertain') {
      add(group, 'missingTargetUncertaintyRecall', output?.status === 'uncertain' && output.targetId === null);
    }
    if (example.expected.targetId !== null) add(group, 'falseUncertainty', output?.status === 'uncertain');
    add(group, 'wrongTargetSelection', typeof output?.targetId === 'string' && output.targetId !== example.expected.targetId);
  }
  normalized.cases.push(result);
}
const save = (name, value) => writeFile(new URL(name, import.meta.url), JSON.stringify(value, null, 2) + '\n');
await save('raw.json', source);
await save('runtime.json', normalized);
console.log(JSON.stringify(normalized.metrics, null, 2));
