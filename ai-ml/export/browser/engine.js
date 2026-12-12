import { modelRequest } from "./shared/config/tasks.mjs";
import { tokenBudgets, validateOutput } from "./guard.js";
import { configureBoundedModelLoading } from "./model-loading.js";

let session;
let busy = false;
const local = path => new URL(path, import.meta.url).href;
const memory = () => performance.memory?.usedJSHeapSize ?? null;

export async function webGpuCapability() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter?.features.has("shader-f16")) throw new Error("WebGPU with shader-f16 is required");
  return { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture,
    maxBufferSize: adapter.limits.maxBufferSize, maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize };
}

async function load() {
  const started = performance.now();
  const gpu = await webGpuCapability();
  const adapterMs = Math.round(performance.now() - started);
  const runtimeStarted = performance.now();
  const { env, pipeline } = await import("./runtime/transformers.web.js");
  const runtimeImportMs = Math.round(performance.now() - runtimeStarted);
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = local("models/");
  env.useBrowserCache = false;
  env.useWasmCache = false;
  env.backends.onnx.wasm.wasmPaths = {
    mjs: local("runtime/ort-wasm-simd-threaded.asyncify.mjs"),
    wasm: local("runtime/ort-wasm-simd-threaded.asyncify.wasm")
  };
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
  configureBoundedModelLoading(env);
  const sessionStarted = performance.now();
  const generator = await pipeline("text-generation", "gemma-4-E2B-it-ONNX",
    { device: "webgpu", dtype: "q4f16", use_external_data_format: true, local_files_only: true });
  return { generator, gpu, setup: { adapterMs, runtimeImportMs,
    modelSessionMs: Math.round(performance.now() - sessionStarted) } };
}

async function generate(messages, maxNewTokens) {
  if (busy) throw new Error("Local Gemma session is busy");
  busy = true;
  let inputs, result;
  try {
    const initial = memory();
    const started = performance.now();
    const reusedSession = session !== undefined;
    session ??= load().catch(error => {
      session = undefined;
      throw new Error("Unable to load local Gemma WebGPU session: " + error.message, { cause: error });
    });
    const { generator, gpu, setup } = await session;
    const loaded = performance.now();
    const { tokenizer, model } = generator;
    const prompt = tokenizer.apply_chat_template(messages, {
      tokenize: false, add_generation_prompt: true, enable_thinking: false
    });
    inputs = tokenizer(prompt, { add_special_tokens: false, truncation: false });
    const promptTokens = inputs.input_ids.dims.at(-1);
    if (promptTokens + maxNewTokens > 2048) throw new Error("Gemma prompt exceeds the verified sequence budget");
    const turnEnd = tokenizer.encode("<turn|>", { add_special_tokens: false });
    if (turnEnd.length !== 1) throw new Error("Unrecognized Gemma stop token");
    const tokenized = performance.now();
    let sawPrompt = false;
    let firstTokenAt;
    const streamer = {
      put() {
        if (sawPrompt) firstTokenAt ??= performance.now();
        sawPrompt = true;
      },
      end() {}
    };
    result = await model.generate({ ...inputs, do_sample: false, use_cache: true,
      max_new_tokens: maxNewTokens, eos_token_id: Number(turnEnd[0]), streamer });
    const generatedAt = performance.now();
    const generated = Array.from(result.data.subarray(promptTokens), Number);
    const stopped = generated.at(-1) === Number(turnEnd[0]);
    const content = tokenizer.decode(stopped ? generated.slice(0, -1) : generated,
      { skip_special_tokens: false, clean_up_tokenization_spaces: false });
    return { content, stopped, reusedSession, loadMs: Math.round(loaded - started),
      ...(reusedSession ? {} : { setup }), generationMs: Math.round(performance.now() - loaded),
      tokenizeMs: Math.round(tokenized - loaded),
      firstTokenMs: firstTokenAt === undefined ? null : Math.round(firstTokenAt - tokenized),
      remainingDecodeMs: firstTokenAt === undefined ? null : Math.round(generatedAt - firstTokenAt),
      promptTokens, generatedTokens: generated.length, jsHeapBeforeBytes: initial, jsHeapAfterBytes: memory(), gpu };
  } finally {
    result?.dispose();
    for (const tensor of new Set(Object.values(inputs ?? {}))) tensor.dispose?.();
    busy = false;
  }
}

export async function infer(task, input, proof) {
  const { messages } = modelRequest(task, input);
  const result = await generate(messages, tokenBudgets[task]);
  try {
    if (!result.stopped) throw new Error("Gemma did not finish within its output budget");
    return { ...result, decision: validateOutput(task, input, result.content, proof) };
  } catch (error) {
    error.measurements = result;
    throw error;
  }
}

export async function smoke() {
  const result = await generate([{ role: "user", content: 'Reply with exactly this JSON object: {"ready":true}' }], 96);
  let passed = false;
  try { passed = JSON.parse(result.content)?.ready === true && result.stopped; } catch { /* report raw output */ }
  return { ...result, passed };
}
