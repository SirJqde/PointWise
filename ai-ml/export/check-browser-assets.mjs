import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { AutoTokenizer, env } from "./browser/runtime/transformers.web.js";
import { tokenBudgets } from "./browser/guard.js";

const browser = new URL("./browser/", import.meta.url);
const model = "gemma-4-E2B-it-ONNX";
const assets = {
  "onnx/embed_tokens_q4f16.onnx": 5621,
  "onnx/embed_tokens_q4f16.onnx_data": 1590689792,
  "onnx/decoder_model_merged_q4f16.onnx": 673231,
  "onnx/decoder_model_merged_q4f16.onnx_data": 1519700992
};
for (const [name, size] of Object.entries(assets)) {
  assert.equal((await stat(new URL("models/" + model + "/" + name, browser))).size, size, name);
}
const localOrigin = "chrome-extension://pointwise-assets/";
env.fetch = async input => {
  const url = new URL(input);
  if (!url.href.startsWith(localOrigin + "models/" + model + "/")) {
    throw new Error("Unexpected model fetch: " + url.href);
  }
  try {
    const bytes = await readFile(new URL(url.pathname.slice(1), browser));
    return new Response(bytes, { headers: { "content-length": String(bytes.length) } });
  }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    return new Response("", { status: 404 });
  }
};
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = localOrigin + "models/";
env.useBrowserCache = false;
env.useFS = false;
const tokenizer = await AutoTokenizer.from_pretrained(model);
const encode = text => tokenizer.encode(text, { add_special_tokens: false });
const decode = ids => tokenizer.decode(ids, { skip_special_tokens: false, clean_up_tokenization_spaces: false });
const manifest = JSON.parse(await readFile(new URL("../data/manifest.json", import.meta.url), "utf8"));
const stats = {};
for (const [file, spec] of Object.entries(manifest.files)) {
  const raw = await readFile(new URL("../data/" + file, import.meta.url));
  assert.equal(createHash("sha256").update(raw).digest("hex"), spec.sha256);
  const rows = raw.toString().trimEnd().split("\n").map(line => JSON.parse(line));
  let maxPrompt = 0;
  let maxAnswer = 0;
  for (const [i, { messages }] of rows.entries()) {
    const { id, task } = spec.rows[i];
    const prefix = tokenizer.apply_chat_template(messages.slice(0, 2),
      { tokenize: false, enable_thinking: false, add_generation_prompt: true });
    const full = tokenizer.apply_chat_template(messages,
      { tokenize: false, enable_thinking: false, add_generation_prompt: false }).trimEnd();
    const answer = messages[2].content + "<turn|>";
    assert.equal(full, prefix + answer, id + " template boundary");
    const promptIds = encode(prefix);
    const answerIds = encode(answer);
    assert.equal(decode(answerIds), answer, id + " assistant mask");
    assert.equal(decode([...promptIds, ...answerIds]), full, id + " full token round-trip");
    assert.ok(answerIds.length <= tokenBudgets[task], id + " output token budget");
    assert.ok(promptIds.length + Math.max(256, tokenBudgets[task]) <= 2048, id + " sequence budget");
    maxPrompt = Math.max(maxPrompt, promptIds.length);
    maxAnswer = Math.max(maxAnswer, answerIds.length);
  }
  stats[file] = { rows: rows.length, maxPrompt, maxAnswer };
}
console.log(JSON.stringify({ mode: "tokenizer-only, no ONNX execution", ...stats }, null, 2));
