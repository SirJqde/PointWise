import test from "node:test";
import assert from "node:assert/strict";
import { cases } from "../dataset/cases.mjs";
import { modelRequest } from "../config/tasks.mjs";
import { LmStudioClient } from "../inference/lm-studio.mjs";
import { score, schemaErrors } from "../evaluation/score.mjs";
import { serializeDomForSlm } from "../../extension/src/model/prompts.js";

test("24 unique fixtures use actual prompt builders and snapshot IDs", () => {
  assert.equal(new Set(cases.map(example => example.id)).size, 24);
  for (const [task, count] of Object.entries({ assess_query: 4, rank_sites: 4, action_plan: 4, next_action: 12 })) {
    assert.equal(cases.filter(example => example.task === task).length, count);
  }
  for (const example of cases.filter(item => item.task === "next_action")) {
    const { messages, schema } = modelRequest(example.task, example.input);
    const snapshot = example.input.filteredDom;
    const ids = snapshot.elements.map(el => el.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every(id => /^pw-\d+$/.test(id)));
    assert.ok(messages[1].content.endsWith(serializeDomForSlm(snapshot)));
    assert.ok(example.expected.targetId === null || ids.includes(example.expected.targetId));
    assert.deepEqual(schemaErrors({ ...example.expected, instruction: "Read the page." }, schema), []);
  }
});

test("client discovers QAT model, sends deterministic schema mode, separates reasoning", async () => {
  const requests = [];
  const client = new LmStudioClient({ fetchImpl: async (url, init) => {
    requests.push({ url, init });
    return Response.json(url.endsWith("/models") ? { data: [{ id: "gemma-4-e2b-it-qat:2" }, { id: "gemma-4-e2b-it-qat" }] }
      : { choices: [{ message: { content: "{}", reasoning_content: "separate" }, finish_reason: "stop" }] });
  } });
  const example = cases.at(-1);
  const response = await client.infer(example.task, example.input, { structured: true });
  const body = JSON.parse(requests[1].init.body);
  assert.equal(body.model, "gemma-4-e2b-it-qat");
  assert.equal(body.temperature, 0);
  assert.equal(body.seed, 42);
  assert.deepEqual(body.response_format.json_schema.schema.properties.targetId.type, ["string", "null"]);
  assert.equal(response.content, "{}");
  assert.equal(response.reasoning, "separate");
  assert.equal(requests[1].init.redirect, "error");
});

test("client rejects external URLs and reports invalid completion envelopes and connection errors", async () => {
  assert.throws(() => new LmStudioClient({ baseUrl: "https://example.org" }), /loopback/);
  const example = cases[0];
  const invalid = new LmStudioClient({ model: "explicit", fetchImpl: async () => Response.json({ choices: [] }) });
  await assert.rejects(invalid.infer(example.task, example.input), /Malformed/);
  const refused = new LmStudioClient({ model: "explicit", fetchImpl: async () => { throw new Error("connection refused"); } });
  await assert.rejects(refused.infer(example.task, example.input), /connection refused/);
  const timeout = new LmStudioClient({ model: "explicit", timeoutMs: 1, fetchImpl: async (_url, { signal }) => {
    await new Promise((_, reject) => {
      const keepAlive = setTimeout(() => reject(new Error("Test timeout exceeded")), 1000);
      signal.addEventListener("abort", () => { clearTimeout(keepAlive); reject(signal.reason); }, { once: true });
    });
  } });
  await assert.rejects(timeout.infer(example.task, example.input), /timed out/);
});

test("raw scorer rejects fences, invented IDs, and separates schema from semantics", () => {
  const example = cases.find(item => item.id === "nav-apply");
  const content = JSON.stringify({ status: "guide", actionType: "click", targetId: "pw-999", instruction: "Click." });
  assert.equal(score(example, "~~~json\n" + content + "\n~~~").checks.strictJson, false);
  const { checks } = score(example, content);
  assert.equal(checks.schema, true);
  assert.equal(checks.validTarget, false);
  assert.equal(checks.target, false);
});
