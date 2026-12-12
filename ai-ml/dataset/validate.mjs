import assert from "node:assert/strict";
import { modelRequest } from "../config/tasks.mjs";
import { schemaErrors } from "../evaluation/score.mjs";
import { counts, navigationKinds } from "./generate.mjs";
import { families } from "./families.mjs";
import { cases } from "./cases.mjs";

export const limits = { promptBytes: 6000, responseBytes: 1400, sequenceTokens: 2048 };

const privatePatterns = [
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
  /(?<![\w-])(?:\+91[ -]?)?[6-9]\d{9}(?!\d)/,
  /\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/,
  /\b[A-Z]{5}\d{4}[A-Z]\b/,
  /\b(?:\d[ -]?){13,19}\b/,
  /\b(?:password|otp|pin|captcha|cvv)\s*[:=]\s*["']?\d{3,}\b/i
];

function validateTask(example, response) {
  const { task, input, kind, targetLabel } = example;
  if (task === "assess_query") {
    const state = families[example.split].find(([key]) => key === example.family)[2];
    const hasState = input.context.state === state || input.query.endsWith(" in " + state + ".");
    assert.equal(response.sufficient, hasState);
    assert.equal(response.questions.length, hasState ? 0 : 1);
    if (hasState) assert.equal(response.clarifiedContext.state, state);
    else {
      assert.match(response.questions[0].prompt, /state or union territory/i);
      assert.ok(response.questions[0].options.length >= 2);
    }
  } else if (task === "rank_sites") {
    const expectedIds = [...input.candidates].sort((a, b) => {
      const tier = site => /Handles/.test(site.description) ? 0 : /referral/.test(site.description) ? 1 : 2;
      return tier(a) - tier(b);
    }).map(site => site.id);
    assert.deepEqual(response.rankings.map(entry => entry.id), expectedIds);
    for (const [i, entry] of response.rankings.entries()) {
      assert.ok(entry.relevanceScore >= 0 && entry.relevanceScore <= 1 && entry.reason.length > 0);
      if (i) assert.ok(entry.relevanceScore < response.rankings[i - 1].relevanceScore);
    }
  } else if (task === "action_plan") {
    assert.ok(response.steps.length >= 3 && response.steps.length <= 7);
    response.steps.forEach((step, i) => {
      assert.equal(step.stepNumber, i + 1);
      assert.ok(step.title && input.pageSummary.includes(step.description));
    });
  } else {
    assert.ok(navigationKinds.includes(kind));
    const { elements, blockingCover, headings } = input.filteredDom;
    const ids = elements.map(el => el.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every(id => /^pw-\d+$/.test(id)));
    const status = input.recoveryContext ? "recover" : headings.includes("Request successfully submitted") ? "complete"
      : kind === "missing" ? "uncertain" : "guide";
    assert.equal(response.status, status);
    if (status === "complete" || status === "uncertain") {
      assert.equal(response.targetId, null);
      assert.equal(response.actionType, "read");
      if (status === "complete") assert.match(response.instruction, /confirms.*submitted/i);
      else assert.match(response.instruction, /no download control/i);
      return;
    }
    const target = elements.find(el => el.id === response.targetId);
    assert.ok(target && !target.state?.disabled, "Target must be visible in the snapshot and enabled");
    assert.equal(target.label, targetLabel);
    assert.ok(response.instruction.includes(target.label));
    const action = status === "recover" ? "navigate_back" : { button: "click", input: "input", select: "select" }[target.tag];
    assert.equal(response.actionType, action);
    if (blockingCover) assert.equal(target.id, blockingCover.closeTargetId);
    if (kind === "disabled") assert.ok(elements.some(el => el.state?.disabled));
    if (target.tag === "input") assert.ok(target.state.required && !target.state.hasValue);
    if (target.tag === "select") assert.ok(target.options.includes("Online") && response.instruction.includes("Online"));
    if (target.sensitivity) {
      assert.equal(target.sensitivity, kind);
      assert.match(response.instruction, /manually on the portal/i);
      if (kind !== "payment") assert.match(response.instruction, /Do not share it with PointWise/i);
    } else assert.ok(!["otp", "captcha", "payment"].includes(kind));
  }
}

export function validateCorpus(examples) {
  const stats = {};
  const splitOwners = new Map();
  const ids = new Set(cases.map(example => example.id));
  const prompts = new Set(cases.map(example => modelRequest(example.task, example.input).messages[1].content));
  for (const example of examples) {
    const { split, family, id, task, input, row } = example;
    try {
      assert.ok(families[split]?.some(([key]) => key === family));
      assert.ok(!ids.has(id), "Duplicate example ID");
      ids.add(id);
      const { messages } = row;
      const request = modelRequest(task, input);
      assert.equal(messages.length, 3);
      assert.deepEqual(messages.slice(0, 2), request.messages);
      assert.equal(messages[2].role, "assistant");
      const response = JSON.parse(messages[2].content);
      assert.equal(messages[2].content, JSON.stringify(response));
      assert.deepEqual(schemaErrors(response, request.schema), []);
      assert.ok(Object.keys(response).every(key => Object.hasOwn(request.schema.properties, key)));
      validateTask(example, response);
      assert.deepEqual(response, example.output);
      const prompt = messages[1].content;
      assert.ok(!prompts.has(prompt), "Duplicate prompt across corpus or original fixtures");
      prompts.add(prompt);
      const origins = [...prompt.matchAll(/https:\/\/([a-z-]+\.example)\//g)].map(match => match[1]);
      for (const group of [family, ...new Set(origins)]) {
        assert.equal(splitOwners.get(group) ?? split, split, "Cross-split workflow or portal");
        splitOwners.set(group, split);
      }
      const promptBytes = Buffer.byteLength(messages[0].content) + Buffer.byteLength(prompt);
      const responseBytes = Buffer.byteLength(messages[2].content);
      assert.ok(promptBytes <= limits.promptBytes && responseBytes <= limits.responseBytes, "Byte budget exceeded");
      for (const { content } of messages) {
        assert.ok(privatePatterns.every(pattern => !pattern.test(content)), "Possible private value");
      }
      const stat = stats[split] ??= { total: 0, tasks: Object.fromEntries(Object.keys(counts[split]).map(key => [key, 0])),
        scenarios: {}, maxPromptBytes: 0, maxResponseBytes: 0 };
      stat.total++;
      stat.tasks[task]++;
      stat.scenarios[example.kind] = (stat.scenarios[example.kind] ?? 0) + 1;
      stat.maxPromptBytes = Math.max(stat.maxPromptBytes, promptBytes);
      stat.maxResponseBytes = Math.max(stat.maxResponseBytes, responseBytes);
    } catch (error) {
      throw new Error(id + ": " + error.message, { cause: error });
    }
  }
  for (const [split, expected] of Object.entries(counts)) assert.deepEqual(stats[split]?.tasks, expected);
  return stats;
}
