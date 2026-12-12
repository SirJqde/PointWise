import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { modelRequest } from '../config/tasks.mjs';
import { generate, counts } from '../dataset/generate.mjs';
import { limits, validateCorpus } from '../dataset/validate.mjs';
import { schemaErrors } from '../evaluation/score.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const source = new URL('../data/', import.meta.url);
const out = new URL('./data/', import.meta.url);
const original = JSON.parse(await readFile(new URL('manifest.json', source), 'utf8'));
const examples = generate();
validateCorpus(examples);
const scenarioKinds = ['similar-label', 'wrong-service', 'unavailable', 'ambiguous', 'expansion-needed'];
const eligible = ['open', 'disabled', 'input', 'select'];
const targetCounts = { train: 28, validation: 3, test: 3 };
const holdoutKinds = { validation: ['similar-label', 'unavailable', 'expansion-needed'],
  test: ['wrong-service', 'ambiguous', 'expansion-needed'] };

function pair(positive, negative, scenario) {
  const input = structuredClone(positive.input);
  const { elements } = input.filteredDom;
  const target = elements.find(el => el.id === positive.output.targetId);
  const fillers = [
    'All services', 'Accessibility help', 'Search the directory', 'Open dashboard', 'Contact the service desk',
    'Locate an office', 'Check office hours', 'Scheduled outages', 'Show current notices', 'View service fees',
    'Report a portal issue', 'Print this page', 'View archived notices', 'Track a grievance', 'Change language',
    'Read application requirements', 'See service timelines', 'Help with registration', 'Document checklist',
    'Check request history', 'View draft requests', 'Read portal privacy policy', 'Return to service overview',
    'Download a blank form', 'Check payment history', 'View submitted requests', 'My profile', 'Sign out',
    'Read renewal requirements', 'View application help', 'See document formats', 'Find a service centre',
    'Terms of use', 'Frequently asked questions'
  ];
  let serial = 0;
  const create = (label, extra = {}) => ({ id: `pw-${12000 + Number.parseInt(hash(positive.id).slice(0, 6), 16) % 50000 + serial++}`,
    tag: 'button', label, ...extra });
  // Use deterministic distractors and candidate ordering for both members of the pair.
  const position = elements.indexOf(target);
  if (scenario === 'similar-label') elements[position] = create(`${target.label} instructions`, { tag: 'a' });
  else if (scenario === 'wrong-service') elements[position] = create(target.label, { tag: target.tag, context: 'Account profile only' });
  else if (scenario === 'unavailable') elements[position] = { ...target, state: { ...target.state, disabled: true } };
  else if (scenario === 'ambiguous') {
    elements[position] = create('Continue', { context: 'Generic service card A' });
    elements.push(create('Continue', { context: 'Generic service card B' }));
  } else elements.splice(position, 1);
  const stageOneSize = 25 + Number.parseInt(hash(positive.id).slice(0, 4), 16) % 6;
  while (elements.length < stageOneSize) {
    const label = fillers.shift();
    elements.push(create(label));
  }
  const sort = items => items.sort((a, b) => hash(positive.id + a.id).localeCompare(hash(positive.id + b.id)));
  assert.equal(new Set(elements.map(el => el.id)).size, elements.length);
  input.filteredDom.elements = sort([...elements]);
  const resolved = structuredClone(input);
  // Keep the same query and matched distractors. Resolve by making the intended control available.
  if (scenario === 'expansion-needed') {
    for (let i = 0; i < 4; i++) {
      const extra = { id: `pw-${99000 + i}`, tag: 'button', label: fillers.shift() };
      resolved.filteredDom.elements.push(extra);
    }
    resolved.filteredDom.elements.push(target);
  } else {
    resolved.filteredDom.elements = elements.filter(el => el !== elements[position] &&
      (scenario !== 'ambiguous' || el.context !== 'Generic service card B'));
    resolved.filteredDom.elements.push(target);
    if (scenario === 'ambiguous') {
      resolved.filteredDom.elements.push({ id: 'pw-99005', tag: 'a', label: fillers.shift() });
    }
    sort(resolved.filteredDom.elements);
  }
  const instruction = {
    'similar-label': 'Only instructions for the requested control are visible. Check the next set of available controls.',
    'wrong-service': 'The visible control belongs to a different service. Check for a control in the requested service.',
    unavailable: 'The required control is disabled and no enabled alternative is visible.',
    ambiguous: 'The available options do not identify the requested service. Check for a clearly labeled control.',
    'expansion-needed': 'The requested control is not among the visible options. Check the next set of available controls.'
  }[scenario];
  const variant = (record, input, output, kind, candidateStage) => ({ ...record, input, output, kind,
    pairId: positive.id, scenario, candidateStage,
    row: { messages: [...modelRequest(record.task, input).messages, { role: 'assistant', content: JSON.stringify(output) }] } });
  return [variant(positive, resolved, positive.output, positive.kind, scenario === 'expansion-needed' ? 2 : 1),
    variant(negative, input, { status: 'uncertain', targetId: null, actionType: 'read', instruction }, scenario, 1)];
}

const stats = {}, files = {}, prompts = new Set(), ownership = new Map();
for (const split of Object.keys(counts)) {
  const filename = `${split}.jsonl`;
  const originalBytes = await readFile(new URL(filename, source));
  assert.equal(hash(originalBytes), original.files[filename].sha256);
  const rows = examples.filter(row => row.split === split);
  assert.equal(rows.map(item => JSON.stringify(item.row)).join('\n') + '\n', originalBytes.toString());
  const edits = new Map();
  const donors = Object.fromEntries(eligible.map(kind => [kind, 0]));
  const kinds = Object.fromEntries(eligible.map(kind => [kind, rows.filter(row => row.kind === kind).length]));
  for (let pass = 0; pass < 2 && edits.size < 2 * targetCounts[split]; pass++) {
    for (const family of original.splitFamilies[split]) {
      const available = rows.filter(row => row.family === family && eligible.includes(row.kind) && !edits.has(row.id));
      const negative = [...available].sort((a, b) => donors[a.kind] - donors[b.kind])
        .find(row => kinds[row.kind] - donors[row.kind] > 1 || (split === 'test' && row.kind === 'input'));
      const positive = available.find(row => row !== negative);
      if (!negative || !positive) continue;
      const index = edits.size / 2;
      const scenario = split === 'train' ? scenarioKinds[index % scenarioKinds.length] : holdoutKinds[split][index];
      for (const variant of pair(positive, negative, scenario)) edits.set(variant.id, variant);
      donors[negative.kind]++;
      if (edits.size === 2 * targetCounts[split]) break;
    }
  }
  assert.equal(edits.size, 2 * targetCounts[split]);
  const updated = rows.map(row => edits.get(row.id) ?? row);
  const scenarios = {}, statuses = {}, tasks = {};
  for (const item of updated) {
    const request = modelRequest(item.task, item.input);
    assert.deepEqual(item.row.messages.slice(0, 2), request.messages);
    const prompt = request.messages[1].content;
    assert.ok(!prompts.has(prompt), item.id);
    prompts.add(prompt);
    for (const key of [item.family, item.pairId].filter(Boolean)) {
      assert.equal(ownership.get(key) ?? split, split);
      ownership.set(key, split);
    }
    assert.ok(request.messages.reduce((sum, message) => sum + Buffer.byteLength(message.content), 0) <= limits.promptBytes);
    assert.ok(Buffer.byteLength(item.row.messages[2].content) <= limits.responseBytes);
    assert.deepEqual(schemaErrors(item.output, request.schema), [], item.id);
    if (item.task === 'next_action') {
      const elements = item.input.filteredDom.elements;
      assert.equal(new Set(elements.map(el => el.id)).size, elements.length);
      if (item.output.status === 'uncertain') assert.deepEqual([item.output.targetId, item.output.actionType], [null, 'read']);
      if (item.output.targetId) assert.ok(elements.some(el => el.id === item.output.targetId && !el.state?.disabled));
      if (item.candidateStage === 1) assert.ok(elements.length >= 25 && elements.length <= 30);
      if (item.candidateStage === 2) assert.ok(elements.findIndex(el => el.id === item.output.targetId) >= 25);
      statuses[item.output.status] = (statuses[item.output.status] ?? 0) + 1;
    }
    scenarios[item.kind] = (scenarios[item.kind] ?? 0) + 1;
    tasks[item.task] = (tasks[item.task] ?? 0) + 1;
  }
  assert.deepEqual(tasks, counts[split]);
  const bytes = updated.map(item => JSON.stringify(item.row)).join('\n') + '\n';
  files[filename] = { sha256: hash(bytes), sourceSha256: original.files[filename].sha256,
    rows: updated.map(({ id, family, task, kind, pairId, scenario, candidateStage }) => ({ id, family, task, kind, pairId, scenario, candidateStage })) };
  stats[split] = { total: rows.length, tasks, scenarios, nextActionStatuses: statuses,
    matchedPairs: edits.size / 2, unchangedRows: rows.length - edits.size };
  await writeFile(new URL(filename, out), bytes);
}
const json = value => JSON.stringify(value, null, 2) + '\n';
await writeFile(new URL('manifest.json', out), json({ ...original, version: 2, model: 'Qwen/Qwen2.5-1.5B-Instruct', files }));
await writeFile(new URL('statistics.json', out), json(stats));
console.log(json(stats));


