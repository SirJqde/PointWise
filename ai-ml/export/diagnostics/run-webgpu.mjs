import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pipeline as stream } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const [exe, mode = "headless", through, verifiedProfile, modelRoot] = process.argv.slice(2);
if (!exe || !["headless", "headed"].includes(mode)) throw new Error("Pass Chrome executable, optional mode and optional last stage");
const wasm = through === "wasm";
const memoryRun = through === "weights-memory";
const modelLoading = memoryRun || ["weights-runtime", "weights-tokenizer", "weights-embedding", "weights-sessions", "weights-generate"].includes(through);
const loadsWeights = memoryRun || ["weights-embedding", "weights-sessions", "weights-generate"].includes(through);
if ((memoryRun || through === "weights-generate") && !modelRoot) throw new Error("Generation requires an explicit step-50 model directory");
const GiB = 2 ** 30;
const root = fileURLToPath(new URL("../../.cache/webgpu-diagnostics/", import.meta.url));
let profile;
if (modelLoading) {
  if (!verifiedProfile || mode !== "headed") throw new Error("Supply the clean headed profile from the successful FP16 WebGPU diagnostic");
  profile = resolve(verifiedProfile);
  const markers = await readFile(join(profile, "..", "stages.jsonl"), "utf8");
  if (!profile.startsWith(root) || !markers.trim().split("\n").some(line => {
    const event = JSON.parse(line);
    return event.stage === "compute-fp16" && event.status === "passed";
  })) throw new Error("Profile is outside diagnostics or lacks a passing FP16 report");
}
const directory = join(root, new Date().toISOString().replace(/[:.]/g, "-") + "-" + mode + (wasm ? "-wasm" : ""));
await mkdir(directory, { recursive: true });
const events = await open(join(directory, "stages.jsonl"), "a");
const stderr = await open(join(directory, "chrome-stderr.log"), "a");
const html = modelLoading
  ? '<!doctype html><title>PointWise model loading diagnostic</title><script type="module" src="/check-model-loading.mjs"></script>'
  : wasm ? '<!doctype html><title>ORT WASM synthetic test</title><pre></pre><script type="module" src="/check-wasm.mjs"></script>'
  : await readFile(new URL("./webgpu.html", import.meta.url));
const assets = new Map();
if (modelLoading) {
  assets.set("/check-model-loading.mjs", new URL("./check-model-loading.mjs", import.meta.url));
  assets.set("/model-loading.js", new URL("../browser/model-loading.js", import.meta.url));
  for (const name of ["transformers.web.js", "ort.webgpu.mjs", "ort-wasm-simd-threaded.asyncify.mjs",
    "ort-wasm-simd-threaded.asyncify.wasm"]) {
    assets.set("/" + name, new URL("../browser/runtime/" + name, import.meta.url));
  }
  const directory = "models/gemma-4-E2B-it-ONNX/";
  const modelDir = modelRoot ? resolve(modelRoot) : fileURLToPath(new URL("../browser/" + directory, import.meta.url));
  if (memoryRun) {
    const staged = resolve(modelDir, "../..");
    for (const path of assets.keys()) {
      if (path === "/check-model-loading.mjs") continue;
      assets.set(path, join(staged, path === "/model-loading.js" ? "" : "runtime", path.slice(1)));
    }
  }
  if (modelRoot) {
    const provenance = JSON.parse(await readFile(join(modelDir, "pointwise_export.json"), "utf8"));
    if (provenance.adapter_sha256 !== "a209eef8861f9dd2202b00822506faccde9a8def1fd870b496ea7e07dfec64a0") {
      throw new Error("Expected the verified step-50 adapter export");
    }
    console.log(JSON.stringify({ modelDir, adapterSha256: provenance.adapter_sha256 }));
  }
  const files = ["config.json", "generation_config.json", "tokenizer_config.json", "tokenizer.json", "chat_template.jinja"];
  if (loadsWeights) {
    for (const session of ["embed_tokens", ...(through !== "weights-embedding" ? ["decoder_model_merged"] : [])]) {
      files.push("onnx/" + session + "_q4f16.onnx", "onnx/" + session + "_q4f16.onnx_data");
    }
  }
  for (const file of files) assets.set("/" + directory + file, join(modelDir, file));
}
let validation;
if (through === "weights-generate") {
  const reports = JSON.parse(await readFile(new URL("../../trained/after.json", import.meta.url), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("../../data/manifest.json", import.meta.url), "utf8"));
  const rows = (await readFile(new URL("../../data/validation.jsonl", import.meta.url), "utf8")).trimEnd().split("\n").map(JSON.parse);
  validation = reports.rows.map(({ id, task, checks }) => {
    const index = manifest.files["validation.jsonl"].rows.findIndex(row => row.id === id);
    return { id, task, checks, messages: rows[index].messages };
  });
}
if (wasm) {
  assets.set("/check-wasm.mjs", new URL("./check-wasm.mjs", import.meta.url));
  for (const name of ["ort.wasm.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
    assets.set("/" + name, new URL("../../.cache/browser-runtime/package-ort/package/dist/" + name, import.meta.url));
  }
  for (const op of ["gather", "matmul", "gqa"]) for (const dtype of ["fp16", "fp32"]) {
    const name = op + "-" + dtype + ".onnx";
    assets.set("/" + name, new URL("../../.cache/wasm-diagnostics/" + name, import.meta.url));
  }
}
let finish;
const result = new Promise(resolve => { finish = resolve; });
let last;
let sample;
let sampler;
let memory;
let persist = Promise.resolve();
let acceptSamples = true;
async function closeSampler() {
  if (!sampler) return;
  acceptSamples = false;
  sampler.kill();
  await persist;
  await memory.close();
}
if (modelLoading) {
  memory = await open(join(directory, "windows-memory.jsonl"), "a");
  sampler = spawn("typeperf.exe", ["\\Memory\\Committed Bytes", "\\Memory\\Commit Limit",
    "\\Memory\\Available Bytes", "-si", "1"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  const firstSample = new Promise((resolve, reject) => {
    sampler.once("error", reject);
    sampler.once("exit", code => reject(new Error("Memory sampling stopped: " + code)));
    createInterface({ input: sampler.stdout }).on("line", line => {
      if (!acceptSamples) return;
      const columns = line.match(/"(?:[^"]|"")*"/g)?.map(value => value.slice(1, -1));
      if (columns?.length !== 4) return;
      const [timestamp, committedBytes, commitLimitBytes, availableBytes] = columns;
      const headroomBytes = Number(commitLimitBytes) - Number(committedBytes);
      if (!(Number(commitLimitBytes) > 0) || !Number.isFinite(headroomBytes)) return;
      sample = { timestamp, committedBytes: Number(committedBytes), commitLimitBytes: Number(commitLimitBytes),
        availableBytes: Number(availableBytes), headroomBytes };
      const snapshot = sample;
      persist = persist.then(async () => {
        await memory.appendFile(JSON.stringify(snapshot) + "\n");
        await memory.sync();
      });
      resolve();
      if (loadsWeights && headroomBytes < 2.5 * GiB) finish("aborted on low commit headroom");
    });
  });
  let timer;
  try {
    await Promise.race([firstSample, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Could not read Windows memory counters")), 7000);
    })]);
    if (loadsWeights && (sample.headroomBytes < 8 * GiB || sample.availableBytes < 4 * GiB)) {
      throw new Error("Weights refused: require at least 8 GiB commit headroom and 4 GiB available physical RAM: " +
        JSON.stringify(sample));
    }
  } catch (error) {
    await Promise.all([events.close(), stderr.close(), closeSampler()]);
    throw error;
  } finally { clearTimeout(timer); }
}
const server = createServer(async (request, response) => {
  try {
    if (request.url === "/event" && request.method === "POST") {
      let body = "";
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 4096) throw new Error("Oversized stage event");
      }
      const event = JSON.parse(body);
      let chromeMemory;
      if (memoryRun && ["browser-baseline", "runtime-imported", "session-ready", "temporary-cleanup",
        "generation-cold", "generation-warm", "post-generation-cleanup", "sessions-released"].includes(event.stage)) {
        try {
          const script = fileURLToPath(new URL("./process-memory.ps1", import.meta.url));
          const command = "& { " + await readFile(script, "utf8") + "\n} -BrowserId " + Number(child.pid);
          const {stdout} = await promisify(execFile)("powershell.exe", ["-NoProfile", "-Command", command],
            { windowsHide: true, timeout: 10000 });
          chromeMemory = JSON.parse(stdout);
        } catch (error) { chromeMemory = {error: error.message.slice(-480)}; }
      }
      last = { ...event, ...(chromeMemory ? {chromeMemory} : {}), ...(sample ? { windowsMemory: sample } : {}) };
      await events.appendFile(JSON.stringify(last) + "\n");
      await events.sync();
      console.log(JSON.stringify(last));
      response.writeHead(204).end();
      if (last.stage === "complete") finish(last.status);
    } else if (request.method === "GET" && request.url?.startsWith("/?")) {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; connect-src 'self'; " +
          (wasm || modelLoading ? "script-src 'self' 'wasm-unsafe-eval'" : "script-src 'unsafe-inline'") }).end(html);
    } else if (request.method === "GET" && request.url === "/validation.json" && validation) {
      response.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify(validation));
    } else if (request.method === "GET" && assets.has(request.url)) {
      const types = { js: "text/javascript", mjs: "text/javascript", wasm: "application/wasm", json: "application/json" };
      const file = assets.get(request.url);
      if (memoryRun && request.url === "/ort-wasm-simd-threaded.asyncify.mjs") {
        const code = await readFile(file, "utf8");
        const marker = "const f=a.subarray(b,b+c);switch(e)";
        if (code.split(marker).length !== 2) throw new Error("Unknown ORT external-data reader");
        const traced = code.replace(marker,
          "const f=a.subarray(b,b+c);globalThis.pointwiseWeightRange(e,b,c,g.HEAPU8.byteLength);switch(e)");
        response.writeHead(200, {"content-type":"text/javascript"}).end(traced);
        return;
      }
      response.writeHead(200, {"content-type": types[request.url.split(".").at(-1)] ?? "application/octet-stream",
        "content-length": (await stat(file)).size });
      await stream(createReadStream(file), response);
    } else {
      response.writeHead(404).end();
    }
  } catch {
    response.writeHead(500).end();
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = new URL("http://127.0.0.1:" + server.address().port + "/?run=1");
if (through && !wasm) url.searchParams.set("through", through);
console.log(directory);
const child = spawn(exe, [...(mode === "headless" ? ["--headless=new"] : []),
  "--disable-background-networking", "--disable-component-update", "--disable-sync",
  "--no-first-run", "--enable-logging=stderr", "--disable-extensions",
  "--user-data-dir=" + (profile ?? join(directory, "profile")), url.href],
  { stdio: ["ignore", "ignore", stderr.fd], windowsHide: mode === "headless" });
const closed = new Promise(resolve => {
  child.once("close", code => resolve(code));
});
child.once("error", error => finish("launch failed: " + error.message));
child.once("exit", (code, signal) => finish("browser exited: " + (signal ?? code)));
const timer = setTimeout(() => finish("timed out"), loadsWeights ? 240000 : 45000);
const status = await result;
clearTimeout(timer);
if (child.exitCode === null && child.signalCode === null) child.kill();
await closed;
server.closeAllConnections();
await new Promise(resolve => server.close(resolve));
await closeSampler();
await Promise.all([events.close(), stderr.close()]);
console.log(JSON.stringify({ status, last, logs: directory }));
if (status !== "passed") process.exitCode = 1;
