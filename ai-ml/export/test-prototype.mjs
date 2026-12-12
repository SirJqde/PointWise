import assert from "node:assert/strict";
import test from "node:test";
import { createModelProvider } from "../.cache/pointwise-webgpu-pretrained/src/model/model-registry.js";

test("prototype reuses the local offscreen host and rejects Gemini selection", async () => {
  let created = 0;
  let exists = false;
  const messages = [];
  globalThis.LanguageModel = { create() { throw new Error("Unexpected Chrome LanguageModel"); } };
  globalThis.fetch = () => { throw new Error("Unexpected external inference"); };
  globalThis.chrome = {
    offscreen: {
      async hasDocument() { return exists; },
      async createDocument() { created++; exists = true; }
    },
    runtime: {
      async sendMessage(message) {
        messages.push(message);
        return message.task === "next_action"
          ? { ok: false, error: "Gemma target is unavailable" }
          : { ok: true, decision: { questions: [], sufficient: true } };
      }
    }
  };
  await assert.rejects(createModelProvider({ provider: "gemini" }), /Local SLM/);
  const provider = await createModelProvider({ provider: "slm-local" });
  const input = { query: "Find a portal" };
  const [one, two] = await Promise.all([provider.assessQuery(input), provider.assessQuery(input)]);
  assert.equal(created, 1);
  assert.ok(one.sufficient && two.sufficient);
  assert.ok(messages.every(message => message.type === "pw:gemma-webgpu:infer" &&
    message.task === "assess_query" && message.input === input));
  await assert.rejects(provider.decideNextAction({ filteredDom: { elements: [] } }), /unavailable/);
  assert.equal(created, 1);
});
