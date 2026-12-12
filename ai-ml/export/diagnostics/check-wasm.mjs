const browser = typeof document !== "undefined";
const root = new URL(browser ? "./" : "../../.cache/browser-runtime/package-ort/package/dist/", import.meta.url);
const fixtures = new URL(browser ? "./" : "../../.cache/wasm-diagnostics/", import.meta.url);
const read = browser ? async url => {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Missing fixture " + url.pathname);
  return new Uint8Array(await response.arrayBuffer());
} : (await import("node:fs/promises")).readFile;
const emit = browser ? async event => {
  document.querySelector("pre").textContent += JSON.stringify(event) + "\n";
  await fetch("/event", { method: "POST", body: JSON.stringify(event) });
} : event => console.log(JSON.stringify(event));
const { env, InferenceSession, Tensor } = await import(new URL("ort.wasm.mjs", root));
env.wasm.wasmBinary = await read(new URL("ort-wasm-simd-threaded.wasm", root));
env.wasm.wasmPaths = { mjs: new URL("ort-wasm-simd-threaded.mjs", root).href };
env.wasm.numThreads = 1;
let passed = true;
for (const op of ["gather", "matmul", "gqa"]) {
  for (const dtype of ["fp16", "fp32"]) {
    const name = op + "-" + dtype;
    const model = await read(new URL(name + ".onnx", fixtures));
    let session;
    try {
      const start = performance.now();
      session = await InferenceSession.create(model, { executionProviders: ["wasm"] });
      const setupMs = performance.now() - start;
      const shape = op === "gqa" ? [1, 1, 256] : [1, 1536];
      const elements = shape.at(-1);
      const x = op === "gather" ? new Tensor("int64", new BigInt64Array([0n]), [1])
        : dtype === "fp16" ? new Tensor("float16", new Uint16Array(elements).fill(0x3c00), shape)
        : new Tensor("float32", new Float32Array(elements).fill(1), shape);
      const timings = [];
      let first;
      for (let i = 0; i < 12; i++) {
        const now = performance.now();
        const { y } = await session.run({ x });
        timings.push(performance.now() - now);
        first = Number(y.data[0]);
        if (dtype === "fp16" && y.data instanceof Uint16Array) {
          first = first === 0x3c00 ? 1 : first === 0x6600 ? 1536 : NaN;
        }
      }
      const warm = timings.slice(2).sort((a, b) => a - b);
      if (Math.abs(first - (op === "matmul" ? 1536 : 1)) > 1 || !Number.isFinite(first)) {
        throw new Error("Unexpected numeric result " + first);
      }
      await emit({ stage: name, status: "passed", setupMs, medianWarmMs: (warm[4] + warm[5]) / 2, first });
    } catch (error) {
      passed = false;
      await emit({ stage: name, status: "failed", error: error.message });
    } finally {
      await session?.release();
    }
  }
}
await emit({ stage: "complete", status: passed ? "passed" : "failed" });
if (!browser && !passed) process.exitCode = 1;
