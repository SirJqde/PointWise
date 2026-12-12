import { generateKeyPairSync } from 'node:crypto';
import { cp, mkdir, open, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
const root = new URL('../../../', import.meta.url);
const target = new URL('ai-ml/.cache/qwen/browser/', root);
const copy = async (from, to = from) => {
  const dest = new URL(to, target);
  await mkdir(new URL('./', dest), { recursive: true });
  await cp(new URL(from, root), dest, { recursive: true });
};
await copy('ai-ml/qwen/browser/probe.js', 'probe.js');
await copy('ai-ml/qwen/browser/loader-fixture.js', 'loader-fixture.js');
await copy('ai-ml/qwen/browser/gpu-readback.js', 'gpu-readback.js');
await copy('ai-ml/qwen/browser/trace-decoder.js', 'trace-decoder.js');
try { await copy('ai-ml/.cache/qwen/reference-steps.json', 'reference-steps.json'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
await copy('ai-ml/qwen/browser/probe.html', 'probe.html');
const validation = (await readFile(new URL('ai-ml/qwen/data/validation.jsonl', root), 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
const long = validation.filter(row => row.messages[0].content.includes('Task: next_action'))
  .reduce((largest, row) => row.messages[1].content.length > largest.messages[1].content.length ? row : largest);
await writeFile(new URL('long-navigation.json', target), JSON.stringify(long.messages.slice(0, 2)));
await copy('ai-ml/export/browser/runtime/', 'runtime/');
const ortRoot = 'ai-ml/.cache/qwen/ort-1.29.0/';
const hash = createHash('sha256');
for await (const chunk of createReadStream(new URL(ortRoot + 'onnxruntime-web-1.29.0.tgz', root))) hash.update(chunk);
if (hash.digest('hex') !== '7a934b7811c3b050ecfb7619722e2b4de771ce6da20520e17a2018a440316ef3') {
  throw new Error('Unexpected ORT Web 1.29.0 tarball');
}
const jspiAssets = ['ort.jspi.mjs', 'ort-wasm-simd-threaded.jspi.mjs', 'ort-wasm-simd-threaded.jspi.wasm'];
for (const name of jspiAssets) await copy(ortRoot + 'package/dist/' + name, 'runtime-jspi/' + name);
const transformers = await readFile(new URL('runtime/transformers.web.js', target), 'utf8');
if (transformers.split('"./ort.webgpu.mjs"').length !== 3) throw new Error('Unexpected Transformers.js ORT imports');
const cacheCondition = 'if (cache_config && selectedDevice === "webgpu") {';
if (transformers.split(cacheCondition).length !== 2) throw new Error('Unexpected Transformers.js KV configuration');
await writeFile(new URL('runtime-jspi/transformers.web.js', target),
  transformers.replaceAll('"./ort.webgpu.mjs"', '"./ort.jspi.mjs"')
    .replace(cacheCondition, 'if (session_options.preferredOutputLocation === undefined && cache_config && selectedDevice === "webgpu") {'));
await copy('ai-ml/export/browser/model-loading.js', 'model-loading.js');
const guard = await readFile(new URL('ai-ml/export/browser/guard.js', root), 'utf8');
await writeFile(new URL('guard.js', target), guard.replaceAll('Gemma', 'Qwen'));
for (const path of ['ai-ml/config/tasks.mjs', 'ai-ml/evaluation/score.mjs', 'ai-ml/dataset/cases.mjs']) {
  await copy(path, 'shared/' + path.slice('ai-ml/'.length));
}
for (const path of ['extension/src/model/prompts.js', 'extension/src/data/gov-sites-db.json']) await copy(path);
const cases = new URL('shared/dataset/cases.mjs', target);
await writeFile(cases, (await readFile(cases, 'utf8')).replace('import { readFileSync } from "node:fs";', '')
  .replace('JSON.parse(readFileSync(new URL("../../extension/src/data/gov-sites-db.json", import.meta.url)))',
    'await (await fetch(new URL("../../extension/src/data/gov-sites-db.json", import.meta.url))).json()'));
const manifest = JSON.parse(await readFile(new URL('ai-ml/export/browser/manifest.json', root), 'utf8'));
manifest.name = 'PointWise Qwen WebGPU Diagnostic';
try { manifest.key = JSON.parse(await readFile(new URL('manifest.json', target), 'utf8')).key; }
catch (error) { if (error.code !== 'ENOENT') throw error; manifest.key = undefined; }
manifest.key ??= generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'der' } }).publicKey.toString('base64');
await writeFile(new URL('manifest.json', target), JSON.stringify(manifest, null, 2));
if (process.argv.includes('--split-weights')) {
  const weight = new URL('models/qwen2.5-1.5b-instruct-external/onnx/model_q4f16.onnx_data', target);
  const folder = new URL(weight.href + '.chunks/');
  await mkdir(folder, { recursive: true });
  let index = 0;
  const chunkBytes = 16 * 1024 ** 2;
  const length = (await stat(weight)).size;
  const file = await open(weight, 'r');
  try {
    for (let offset = 0; offset < length; offset += chunkBytes) {
      const bytes = Buffer.allocUnsafe(Math.min(chunkBytes, length - offset));
      const { bytesRead } = await file.read(bytes, 0, bytes.length, offset);
      if (bytesRead !== bytes.length) throw new Error('Incomplete source weight read');
      await writeFile(new URL(String(index++), folder), bytes);
    }
  } finally { await file.close(); }
}
async function size(path) {
  const entries = await readdir(path, { withFileTypes: true });
  const bytes = await Promise.all(entries.map(entry => {
    const file = new URL(entry.name + (entry.isDirectory() ? '/' : ''), path);
    return entry.isDirectory() ? size(file) : stat(file).then(s => s.size);
  }));
  return bytes.reduce((sum, value) => sum + value, 0);
}
const production = await size(new URL('extension/', root));
const runtime = await size(new URL('runtime-jspi/', target));
for (const entry of await readdir(new URL('models/', target), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const variant = new URL(`models/${entry.name}/`, target);
  const graphDir = new URL('onnx/', variant);
  const graphNames = (await readdir(graphDir, { withFileTypes: true })).filter(item => item.isFile()).map(item => item.name);
  const graphBytes = Object.fromEntries(await Promise.all(graphNames.map(async name =>
    [name, (await stat(new URL(name, graphDir))).size])));
  await writeFile(new URL('graph-sizes.json', variant), JSON.stringify(graphBytes) + '\n');
  const model = await size(variant) - await size(new URL('model_q4f16.onnx_data.chunks/', graphDir)).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return 0;
  });
  for (const graph of graphNames.filter(name => name.endsWith('.onnx'))) {
    const alternateBytes = graphNames.filter(name => name.endsWith('.onnx') && name !== graph)
      .reduce((sum, alternate) => sum + graphBytes[alternate], 0);
    console.log(JSON.stringify({ variant: entry.name, graph, production, model: model - alternateBytes, runtime,
      projectedUncompressedBytes: production + model - alternateBytes + runtime }, null, 2));
  }
}
