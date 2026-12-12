import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import test from "node:test";
import { counts, generate } from "../dataset/generate.mjs";
import { validateCorpus } from "../dataset/validate.mjs";
import { serializeDomForSlm } from "../../extension/src/model/prompts.js";

test("the validated splits reproduce the checked-in SFT exports and manifest hashes", async () => {
  const corpus = generate();
  validateCorpus(corpus);
  const read = name => readFile(new URL("../data/" + name, import.meta.url), "utf8");
  const manifest = JSON.parse(await read("manifest.json"));
  for (const split of Object.keys(counts)) {
    const name = split + ".jsonl";
    const content = await read(name);
    const rows = corpus.filter(example => example.split === split);
    assert.deepEqual(content.trimEnd().split("\n").map(line => JSON.parse(line)), rows.map(({ row }) => row));
    assert.equal(createHash("sha256").update(content).digest("hex"), manifest.files[name].sha256);
    assert.deepEqual(manifest.files[name].rows.map(row => row.id), rows.map(row => row.id));
  }
});

test("all records carry their task schema and navigation preserves production DOM serialization", () => {
  for (const { task, row, input } of generate()) {
    const [system, user, assistant] = row.messages;
    assert.match(system.content, /without Markdown fences/);
    assert.ok(system.content.includes("Task: " + task + "\nOutput JSON Schema: "));
    assert.doesNotThrow(() => JSON.parse(assistant.content));
    if (task === "next_action") assert.ok(user.content.endsWith(serializeDomForSlm(input.filteredDom)));
  }
});

test("validation rejects semantically incorrect targets, ungrounded ranks and duplicates", () => {
  function corrupt(select, update, error) {
    const corpus = generate();
    const example = corpus.find(select);
    update(example);
    example.row.messages[2].content = JSON.stringify(example.output);
    assert.throws(() => validateCorpus(corpus), error);
  }
  corrupt(row => row.kind === "disabled", row => {
    row.output.targetId = row.input.filteredDom.elements.find(element => element.state.disabled).id;
  }, /enabled/);
  corrupt(row => row.task === "rank_sites", row => {
    row.output.rankings[0].id = "invented";
  }, /invented/);
  corrupt(row => row.kind === "otp", row => {
    row.output.instruction = "Enter the One-time password (OTP) and send the value back.";
  }, /manually on the portal/);
  const corpus = generate();
  assert.throws(() => validateCorpus([...corpus, corpus[0]]), /Duplicate example ID/);
});
