# Qwen JSPI memory optimization

**The loopback run met the memory budget. Qwen remains blocked for production by invalid generation and an installed-MV3 initializer failure.** The LM Studio Coder results were excluded from accuracy and equivalence checks.

| Run | Cold initialization peak physical increase | Steady after load | Peak inference increase | Cold / warm minimal generation |
| --- | ---: | ---: | ---: | ---: |
| Original ORT inline | 3.37 GB at abort | — | — | — |
| Original ORT external data | 5.20 GB at abort | — | — | — |
| ORT 1.29.0 JSPI, unchanged external graph | 3.30 GB at abort | — | — | — |
| ORT 1.29.0 JSPI, sharded tied FP16 weights and last-token Gemm | 1.99 GB | 1.94 GB | 2.42 GB | 4.07 s / 1.53 s, invalid outputs |

The original runs and first JSPI run used one-second system samples and earlier probes used different idle baselines. The sharded run used the settled browser baseline and approximately 100 ms Windows available-physical samples. Its cold initialization completed in 5.89 s. Six requests used approximately 1.89–2.11 GB after cleanup with no steady upward trend in this limited run. After disposing the model, the last sampled increase was 0.59 GB. System commit peaked at +2.76 GB, browser private resident peaked at 2.52 GB absolute, and shared GPU allocation peaked at 1.72 GB absolute. These counters were recorded separately. JS heap was recorded in follow-up diagnostics. WASM linear-memory residency was not isolated from Chrome process or system counters.

Transformers.js 4.2.0 stays pinned. Its one ORT binding uses the official matching 1.29.0 JSPI module, glue and WASM. The runtime checks native JSPI support and ORT version, rejects full weight conversion, and records actual Blob slices. The unchanged graph requested a 466,747,392-byte embedding range. Sharding the existing FP16 matrix into eight contiguous external ranges reduced the largest read to 58,343,424 bytes. ORT read 487 ranges totaling 1,220,770,816 bytes. All variants reference the same weight sidecar. The staged package chunks hash to the same SHA-256 as that sidecar. The graph retains the complete prompt and computes vocabulary logits for the final hidden state, so the FP32 output is 607,744 bytes per step rather than that amount per prompt token. Projected package size is **1.247 GB** for one graph and one runtime. [Upstream JSPI range loading](https://github.com/microsoft/onnxruntime/pull/29477) · [ORT 1.29.0](https://github.com/microsoft/onnxruntime/releases/tag/v1.29.0)

A synthetic FP16 CPU-ORT comparison produced identical final-token logits and shard boundary lookups. Full model equivalence failed verification. All four PointWise task outputs were invalid JSON in the complete loopback run and the missing-target prompt never produced a valid uncertainty decision. CPU KV output readback kept WebGPU execution and reproduced the invalid minimal output. A second projection variant using explicit MatMul with graph optimizations disabled also ran within budget for minimal generation, but its first prefill step returned all-zero logits. Numerical diagnostics are the next priority. Longer navigation and repeated-request quality across successful sessions remain unverified.

An offline MV3 diagnostic extension installed into a fresh Chrome profile and loaded the hardware adapter, tokenizer, local runtime and WASM. Native loading of the full extension Blob exited Chrome. Bounded OPFS and package-range variants got as far as the first 24 KiB external initializer before ORT reported a memory-copy failure. End-to-end MV3 generation was not verified. The current harness uses package chunks and the official ORT range loader, and never requests the full weight resource in MV3.

## Reproduce

```powershell
npm.cmd pack onnxruntime-web@1.29.0 --pack-destination ai-ml/.cache/qwen/ort-1.29.0 --quiet
tar -xf ai-ml/.cache/qwen/ort-1.29.0/onnxruntime-web-1.29.0.tgz -C ai-ml/.cache/qwen/ort-1.29.0
python ai-ml/qwen/export/optimize_browser_graph.py ai-ml/.cache/qwen/browser/models/qwen2.5-1.5b-instruct-external
node ai-ml/qwen/browser/stage.mjs --split-weights
node ai-ml/qwen/browser/run.mjs 'C:/Program Files/Google/Chrome/Application/chrome.exe' --loopback --jspi --sharded
node ai-ml/qwen/browser/run.mjs 'C:/Program Files/Google/Chrome/Application/chrome.exe' --install --jspi --sharded --minimal
```

Create the ORT staging directory before running the commands. Logs live under `ai-ml/.cache/qwen/measurements/`. The complete loopback run is `2026-12-12T00-30-12-808Z`, the installed package-range run is `2026-12-12T00-37-19-693Z`, and the MatMul diagnostic is `2026-12-12T00-38-10-644Z`.

Compare the first three prefill/decode steps against a trusted standard Qwen reference, capturing hidden state entering the head, the returned logits, and per-layer KV outputs. Separately reduce the MV3 error to an upstream ORT 1.29.0 fixture that reads one external initializer from an extension origin. Keep the embedding in FP16 while resolving these issues. At 151,936 × 1,536, raw packed INT8 and INT4 storage would be about 233 MB and 117 MB respectively before scales. The runtime needs GPU lookup and projection kernels that consume the same packing without full FP16 reconstruction or a separately packed projection copy. Benchmark lookup and decode latency and recheck exact targets and uncertainty if precision changes are approved. No embedding quantization was performed.
