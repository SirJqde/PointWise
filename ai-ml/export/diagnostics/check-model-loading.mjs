import { configureBoundedModelLoading } from "./model-loading.js";

const stage = new URL(location.href).searchParams.get("through");
const model = "gemma-4-E2B-it-ONNX";
async function emit(event) {
  const response = await fetch("/event", { method: "POST", body: JSON.stringify({
    ...event, time: new Date().toISOString(), jsHeapBytes: performance.memory?.usedJSHeapSize ?? null
  }) });
  if (!response.ok) throw new Error("Host refused to continue: " + await response.text());
}
let generator;
let stopAfterEmbedding = false;
let ranges;
const seen = new Set();
if (stage === "weights-memory") {
  globalThis.pointwiseWeightRange = (kind, offset, length, wasmHeapBytes) => {
    ranges.wasmHeapBytes = wasmHeapBytes;
    ranges[kind === 0 ? "wasmCopyBytes" : "deviceUploadBytes"] += length;
    const key = offset + "/" + length;
    if (seen.has(key)) ranges.repeatedRangeBytes += length;
    seen.add(key);
  };
}
async function generate(messages, budget) {
  const {model, tokenizer} = generator;
  const prompt = tokenizer.apply_chat_template(messages, {tokenize: false, enable_thinking: false, add_generation_prompt: true});
  const inputs = tokenizer(prompt, {add_special_tokens: false});
  const eos = Number(tokenizer.encode("<turn|>", {add_special_tokens: false})[0]);
  const start = performance.now();
  let output, tokens;
  try {
    output = await model.generate({...inputs, use_cache: true, do_sample: false, eos_token_id: eos, max_new_tokens: budget});
    tokens = Array.from(output.data.subarray(inputs.input_ids.dims.at(-1)), Number);
  } finally {
    output?.dispose();
    for (const tensor of new Set(Object.values(inputs))) tensor.dispose?.();
  }
  const stopped = tokens.at(-1) === eos;
  return { ms: Math.round(performance.now() - start), stopped, tokens: tokens.length,
    content: tokenizer.decode(stopped ? tokens.slice(0, -1) : tokens, {skip_special_tokens: false}) };
}

function schemaValid(value, schema) {
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (![schema.type].flat().some(t => t === type || (t === "integer" && Number.isInteger(value)))) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (type === "array" && schema.items) return value.every(item => schemaValid(item, schema.items));
  if (type === "object") return (schema.required ?? []).every(key => Object.hasOwn(value, key)) &&
    Object.entries(schema.properties ?? {}).every(([key, s]) => !Object.hasOwn(value, key) || schemaValid(value[key], s));
  return true;
}
try {
  if (stage === "weights-memory") await emit({ stage: "browser-baseline" });
  const { pipeline, AutoTokenizer, env } = await import("./transformers.web.js");
  await emit({ stage: "runtime-imported", status: "passed" });
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = "chrome-extension://pointwise-memory-diagnostic/models/";
  env.useBrowserCache = false;
  env.useWasmCache = false;
  env.backends.onnx.wasm.wasmPaths = {
    mjs: new URL("./ort-wasm-simd-threaded.asyncify.mjs", location.href).href,
    wasm: new URL("./ort-wasm-simd-threaded.asyncify.wasm", location.href).href
  };
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
  env.fetch = (input, options) => {
    const url = new URL(input);
    if (!url.href.startsWith(env.localModelPath)) throw new Error("Unexpected model fetch");
    return fetch(url.pathname, options);
  };
  configureBoundedModelLoading(env, async event => {
    if (stage === "weights-memory" && event.stage === "asset-loading") {
      seen.clear();
      ranges = {wasmCopyBytes: 0, deviceUploadBytes: 0, repeatedRangeBytes: 0};
    }
    if (stage === "weights-memory" && event.stage === "session-ready") event = {...event, ranges};
    if (stage === "weights-embedding" && event.stage === "asset-loading" && event.session !== "embed_tokens") {
      if (!stopAfterEmbedding) throw new Error("Embedding session was not initialized first");
      throw new Error("PointWise diagnostic stopped before decoder");
    }
    if (event.stage === "session-ready" && event.session === "embed_tokens") stopAfterEmbedding = true;
    await emit(event);
  });
  if (stage === "weights-tokenizer") {
    await emit({ stage: "tokenizer-start", status: "started" });
    const tokenizer = await AutoTokenizer.from_pretrained(model, { local_files_only: true });
    if (!tokenizer.encode("PointWise").length) throw new Error("Tokenizer returned no tokens");
    await emit({ stage: "tokenizer-ready", status: "passed" });
  } else if (["weights-embedding", "weights-sessions", "weights-generate", "weights-memory"].includes(stage)) {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter?.features.has("shader-f16")) throw new Error("WebGPU shader-f16 unavailable");
    try {
      generator = await pipeline("text-generation", model,
        { device: "webgpu", dtype: "q4f16", use_external_data_format: true, local_files_only: true });
    } catch (error) {
      if (!(stage === "weights-embedding" && stopAfterEmbedding &&
            error.message.includes("PointWise diagnostic stopped before decoder"))) throw error;
    }
    if (stage === "weights-memory") await emit({stage: "temporary-cleanup"});
    if (stage === "weights-generate" || stage === "weights-memory") {
      const probe = [{role:"user", content:'Reply with exactly this JSON object: {"ready":true}'}];
      for (const label of ["cold", "warm"]) {
        await emit({stage: "generation-" + label, status: "started"});
        const output = await generate(probe, 96);
        if (!output.stopped || JSON.parse(output.content)?.ready !== true) throw new Error("Minimal JSON generation failed");
        await emit({stage: "generation-" + label, status: "passed", ...output});
      }
      if (stage === "weights-memory") await emit({stage: "post-generation-cleanup"});
      for (const row of stage === "weights-memory" ? [] : await (await fetch("/validation.json")).json()) {
        await emit({stage:"validation-start", id:row.id, task:row.task});
        const output = await generate(row.messages.slice(0, 2), 256);
        let value;
        try { value = JSON.parse(output.content); } catch {}
        const schema = JSON.parse(row.messages[0].content.split("\nOutput JSON Schema: ")[1]);
        const gold = JSON.parse(row.messages[2].content);
        const jsonSchema = schemaValid(value, schema);
        const target = row.task === "next_action" && jsonSchema
          ? ["status","targetId","actionType"].every(k => value[k] === gold[k]) : null;
        await emit({stage:"validation", id:row.id, task:row.task, colab:row.checks, jsonSchema, target, ...output});
      }
    }
    await generator?.dispose();
    await emit({ stage: "sessions-released", status: "passed" });
  }
  await emit({ stage: "complete", status: "passed" });
} catch (error) {
  await emit({ stage: "complete", status: "failed", message: error.message });
}
