import { modelRequest } from './shared/config/tasks.mjs';
import { score } from './shared/evaluation/score.mjs';
import { cases } from './shared/dataset/cases.mjs';
import { configureBoundedModelLoading, readExactBytes } from './model-loading.js';
import { tokenBudgets, validateOutput } from './guard.js';

const emit = async (stage, data = {}) => {
  const body = JSON.stringify({ stage, timestamp: Date.now(), jsHeapBytes: performance.memory?.usedJSHeapSize, ...data });
  if (location.protocol === 'chrome-extension:') console.log('POINTWISE_QWEN ' + body);
  else return fetch('/event', { method: 'POST', body }).then(response => {
    if (!response.ok) throw new Error('Host stopped the probe');
  });
};
const rest = () => new Promise(resolve => setTimeout(resolve, 2200));
const local = path => new URL(path, import.meta.url).href;
const graph = 'model_q4f16.onnx';
const params = new URL(location.href).searchParams;
const jspi = params.has('jspi');
const repacked = jspi || params.has('external');
const maxSequence = 2048;

function packagedWeights(url, length) {
  // Use the upstream Blob range interface without asking Chrome to assemble a 1.22 GB Blob.
  // Keep at most one package chunk cached while ORT streams an initializer.
  const source = new Blob();
  Object.defineProperty(source, 'size', { value: length });
  const chunkBytes = 16 * 1024 ** 2;
  let index = -1, chunk;
  source.slice = (start, end) => ({
    size: end - start,
    stream() {
      let cursor = start;
      return new ReadableStream({
        async pull(controller) {
          if (cursor === end) { controller.close(); return; }
          const next = Math.floor(cursor / chunkBytes);
          if (next !== index) {
            const response = await fetch(url + '.chunks/' + next);
            if (!response.ok) throw new Error('Unable to read a packaged weight chunk');
            const bytes = new Uint8Array(await response.arrayBuffer());
            if (bytes.byteLength !== Math.min(chunkBytes, length - next * chunkBytes)) {
              throw new Error('Invalid packaged weight chunk length');
            }
            chunk = bytes;
            index = next;
          }
          const localOffset = cursor - next * chunkBytes;
          const take = Math.min(end - cursor, chunk.length - localOffset);
          controller.enqueue(chunk.subarray(localOffset, localOffset + take));
          cursor += take;
        }
      });
    }
  });
  return source;
}

async function run() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter?.features.has('shader-f16') || adapter.info.isFallbackAdapter) throw new Error('Hardware WebGPU shader-f16 required');
  await emit('baseline', { gpu: { vendor: adapter.info.vendor, architecture: adapter.info.architecture,
    device: adapter.info.device, maxBufferSize: adapter.limits.maxBufferSize } });
  await rest();
  await emit('browser-idle');
  const start = performance.now();
  if (jspi && (typeof WebAssembly.Suspending !== 'function' || typeof WebAssembly.promising !== 'function')) {
    throw new Error('Chrome WebAssembly JSPI is unavailable');
  }
  const runtime = jspi ? 'runtime-jspi' : 'runtime';
  const wasm = 'ort-wasm-simd-threaded.' + (jspi ? 'jspi' : 'asyncify');
  const wasmPaths = { mjs: local(runtime + '/' + wasm + '.mjs'), wasm: local(runtime + '/' + wasm + '.wasm') };
  if (params.has('loader-fixture')) {
    const { checkLoader } = await import('./loader-fixture.js');
    await checkLoader({ emit, local, wasmPaths });
    return;
  }
  const { env, AutoTokenizer, AutoModelForCausalLM } = await import(local(runtime + '/transformers.web.js'));
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = '/models/';
  env.useBrowserCache = false;
  env.useWasmCache = false;
  env.backends.onnx.wasm.wasmPaths = wasmPaths;
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
  configureBoundedModelLoading(env, event => emit(event.stage, event));
  const name = 'qwen2.5-1.5b-instruct' + (repacked ? '-external' : '');
  const weightFile = repacked ? graph + '_data' : graph;
  const response = await fetch(local(`models/${name}/graph-sizes.json`));
  if (!response.ok) throw new Error('Missing pinned browser graph sizes');
  const weightBytes = (await response.json())[weightFile];
  if (!Number.isSafeInteger(weightBytes) || weightBytes < 1) throw new Error('Invalid browser graph size');
  let ownedBuffer;
  Object.assign(env.pointwiseModelLoading, {
    expectedSize: path => path.split('/').at(-1) === weightFile ? weightBytes : undefined,
    async external(path, response) {
      if (jspi || path.split('/').at(-1) !== weightFile) return undefined;
      const bytes = await readExactBytes(response, weightBytes, (stage, bytes) => emit(stage, { bytes }));
      if (repacked) ownedBuffer = bytes;
      return bytes;
    },
    release(files) {
      const bytes = files?.find(file => file.data === ownedBuffer)?.data;
      if (!bytes) return 0;
      const size = bytes.byteLength;
      bytes.buffer.transfer(0);
      ownedBuffer = undefined;
      return size;
    }
  });
  const tokenizer = await AutoTokenizer.from_pretrained(name, { local_files_only: true });
  const end = tokenizer.encode('<|im_end|>', { add_special_tokens: false });
  if (end.length !== 1 || Number(end[0]) !== 151645) throw new Error('Unexpected Qwen assistant EOS');
  await emit('tokenizer-ready');
  if (params.has('capability')) return;
  const loadOptions = { device: 'webgpu', dtype: 'q4f16',
    use_external_data_format: repacked && !jspi, local_files_only: true };
  if (params.has('sharded')) {
    if (!jspi) throw new Error('The sharded graph requires the JSPI probe');
    loadOptions.model_file_name = params.has('matmul') ? 'model_sharded_matmul' : 'model_sharded';
  }
  const trace = params.has('trace-decoder');
  if (params.has('stable-norm')) loadOptions.model_file_name = trace ? 'model_stable_trace' : 'model_stable';
  else if (trace) loadOptions.model_file_name = 'model_trace';
  const ranges = { count: 0, bytes: 0, largest: 0 };
  let weightBacking;
  let ortRuntime;
  if (jspi) {
    ortRuntime = await import(local(runtime + '/ort.jspi.mjs'));
    const { env: ort } = ortRuntime;
    if (ort.versions.web !== '1.29.0') throw new Error('Unexpected JSPI ORT package version');
    await emit('blob-fetch-start', { runtime: ort.versions.web });
    const url = local(`models/${name}/onnx/${weightFile}`);
    if (location.protocol === 'chrome-extension:') weightBacking = { blob: packagedWeights(url, weightBytes) };
    else {
      const weights = await fetch(url);
      if (!weights.ok) throw new Error('Unable to read local external weights');
      weightBacking = { blob: await weights.blob() };
    }
    const { blob } = weightBacking;
    if (blob.size !== weightBytes) throw new Error('External weight length mismatch');
    const slice = blob.slice.bind(blob);
    blob.slice = (start, end) => {
      const range = slice(start, end);
      if (range.size >= weightBytes) throw new Error('Unexpected full weight slice');
      ranges.count++;
      ranges.bytes += range.size;
      ranges.largest = Math.max(ranges.largest, range.size);
      if (ranges.count === 1) void emit('first-weight-range', { start, end }).catch(() => {});
      return range;
    };
    blob.arrayBuffer = blob.stream = blob.bytes = () => { throw new Error('Unexpected full weight materialization'); };
    loadOptions.session_options = { externalData: [{ path: weightFile, data: blob }] };
    if (params.has('matmul')) loadOptions.session_options.graphOptimizationLevel = 'disabled';
    if (params.has('cpu-kv')) {
      // Diagnostic only. Execution remains WebGPU while cache outputs are read back.
      loadOptions.session_options.preferredOutputLocation = 'cpu';
    }
    if (params.has('async-logits') || trace) {
      const outputs = { logits: 'gpu-buffer' };
      if (trace) Object.assign(outputs, { '/model/embed_tokens/Gather_output_0': 'gpu-buffer', pw_final_hidden: 'gpu-buffer',
        '/model/layers.27/Add_1_output_0': 'gpu-buffer', pw_trace_rms_stat: 'gpu-buffer' });
      for (let layer = 0; layer < 28; layer++) {
        outputs[`present.${layer}.key`] = 'gpu-buffer';
        outputs[`present.${layer}.value`] = 'gpu-buffer';
      }
      loadOptions.session_options.preferredOutputLocation = outputs;
    }
    await emit('blob-ready', { bytes: blob.size, jsHeapBytes: performance.memory?.usedJSHeapSize });
  }
  let model;
  try {
    model = await AutoModelForCausalLM.from_pretrained(name, loadOptions);
    if (jspi && !ranges.count) {
      await model.dispose();
      throw new Error('ORT never read an initializer range');
    }
  } finally {
    delete loadOptions.session_options;
    weightBacking = undefined;
    if (jspi) await emit('weight-ranges', ranges);
  }
  emit('initialization-complete', { ms: Math.round(performance.now() - start) });
  await rest();
  let releaseReadback;
  try {
    const minimal = [{ role: 'user', content: 'Reply with exactly this JSON object: {"ready":true}' }];
    if (trace) {
      const { traceDecoder } = await import('./trace-decoder.js');
      const promptIds = tokenizer.encode(tokenizer.apply_chat_template(minimal, {
        tokenize: false, add_generation_prompt: true
      }), { add_special_tokens: false });
      const fixture = await fetch(local('reference-steps.json'));
      const reference = fixture.ok ? await fixture.json() : undefined;
      await traceDecoder({ session: model.sessions.model, ort: ortRuntime, promptIds, emit, reference });
      return;
    }
    if (params.has('async-logits')) {
      const { readGpuLogits } = await import('./gpu-readback.js');
      releaseReadback = readGpuLogits(model.sessions.model, ortRuntime);
    }
    async function generate(id, messages, limit, example) {
      const prompt = tokenizer.apply_chat_template(messages, { tokenize: false, add_generation_prompt: true });
      const inputs = tokenizer(prompt, { add_special_tokens: false, truncation: false });
      const promptTokens = inputs.input_ids.dims.at(-1);
      let result, chunks = 0, first;
      const scoreTrace = [];
      const started = performance.now();
      try {
        if (promptTokens + limit > maxSequence) throw new Error('Sequence exceeds the 2048 token probe budget');
        await emit('prefill', { id, promptTokens,
          ...(id === 'cold' && { promptIds: Array.from(inputs.input_ids.data, Number) }) });
        result = await model.generate({ ...inputs, do_sample: false, repetition_penalty: 1, use_cache: true,
          max_new_tokens: limit, eos_token_id: 151645, pad_token_id: 151643,
          logits_processor: [(_ids, logits) => {
            if (scoreTrace.length < 3) {
              let nonfinite = 0, nonzero = 0, topId = 0, top = -Infinity;
              const values = logits.data;
              for (let i = 0; i < values.length; i++) {
                if (!Number.isFinite(values[i])) nonfinite++;
                else {
                  if (values[i] !== 0) nonzero++;
                  if (values[i] > top) { top = values[i]; topId = i; }
                }
              }
              scoreTrace.push({ nonfinite, nonzero, topId, top: Number.isFinite(top) ? top : null });
            }
            return logits;
          }], streamer: {
            put() { if (++chunks === 2) { first = performance.now(); void emit('decode', { id }).catch(() => {}); } }, end() {}
          } });
        const finished = performance.now();
        const tokens = Array.from(result.data.subarray(promptTokens), Number);
        const stopped = tokens.at(-1) === 151645;
        const raw = tokenizer.decode(stopped ? tokens.slice(0, -1) : tokens,
          { skip_special_tokens: false, clean_up_tokenization_spaces: false });
        const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n```\s*$/i.exec(raw)?.[1];
        let guardError, decision;
        if (example) {
          try { decision = validateOutput(example.task, example.input, raw); }
          catch (error) { guardError = error.message; }
        }
        let minimalPassed, minimalSemanticPassed;
        if (id === 'cold' || id === 'warm' || id === 'warm-after-tasks') {
          try { minimalPassed = stopped && JSON.parse(raw)?.ready === true; }
          catch { minimalPassed = false; }
          try { minimalSemanticPassed = stopped && JSON.parse(fenced ?? raw)?.ready === true; }
          catch { minimalSemanticPassed = false; }
        }
        await emit('generation', { id, raw, stopped, minimalPassed, minimalSemanticPassed, promptTokens, generatedTokens: tokens.length,
          ...(id === 'cold' && { continuation: tokens.slice(0, 3), generatedIds: tokens }),
          ms: Math.round(finished - started), firstTokenMs: first ? Math.round(first - started) : null,
          decodeMs: first ? Math.round(finished - first) : null, checks: example && score(example, raw).checks,
          ...(fenced && example && { unfencedChecks: score(example, fenced).checks }), decision, guardError, scoreTrace });
      } finally {
        result?.dispose();
        for (const tensor of new Set(Object.values(inputs))) tensor.dispose?.();
        await emit('request-cleanup', { id });
      }
      await rest();
    }
    await generate('cold', minimal, 16);
    await generate('warm', minimal, 16);
    if (params.has('minimal')) return;
    const repeatLong = params.has('repeat-long');
    if (!repeatLong) {
      for (const example of cases.filter(row => ['assess-certificate', 'rank-delhi', 'plan-delhi', 'nav-missing'].includes(row.id))) {
        await generate(example.id, modelRequest(example.task, example.input).messages, tokenBudgets[example.task], example);
      }
    }
    const long = await (await fetch(local('long-navigation.json'))).json();
    await generate('long-navigation', long, tokenBudgets.next_action);
    if (repeatLong) {
      await generate('long-navigation-repeat-1', long, tokenBudgets.next_action);
      await generate('long-navigation-repeat-2', long, tokenBudgets.next_action);
    }
    await generate('warm-after-tasks', minimal, 16);
  } finally {
    releaseReadback?.();
    await model.dispose();
    emit('session-released');
    await rest();
  }
}
try { await run(); await emit('done'); }
catch (error) { await emit('error', { error: error.stack ?? String(error) }); }

