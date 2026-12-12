# Qwen pre-training verification

## Fixes

- **Generation.** The old WebGPU graph returned an infinite final RMS statistic on forced step three. Its finite input had a squared sum of about 75,280, above the FP16 maximum of 65,504. The final hidden vector and vocabulary logits collapsed to zero. This reproduced when recomputing the prefix without cached KV. All 57 RMS norms now calculate the statistic and normalization in FP32, with the original FP16 weights and output dtype. The sharded matrix bytes and final-token projection are retained.
- **Offline MV3.** The 24 KiB read failed when the probe called `.catch()` on an extension logger that returned `undefined`. After the logger fix, the fixture reached GPU execution and exposed a second failure in ORT's synchronous buffer download. Explicit asynchronous WebGPU readback passed all 192 FP16 fixture checks. The Qwen probe uses the same readback for logits, keeping KV on GPU and ORT Web 1.29.0 unchanged.

## Evidence

The unchanged q4f16 ONNX graph with CPU ORT chose tokens `73594, 2236, 198` on the three forced comparisons. The fixed WebGPU graph chose the same IDs, with zero error in the compared embedding vectors, sampled logit cosine similarity from 0.998999 to 0.999606, and layer-0 key sample relative RMSE below 0.006%. The layer-27 value samples had 3.9–6.2% relative RMSE across execution providers. The complete 13-token greedy minimal answer, including EOS, matched the original graph in installed MV3. The eight FP16 shard offsets cover exactly the tied embedding byte range, and the other initializer descriptors are identical.

Installed Chrome with ORT Web 1.29.0 JSPI completed eight requests offline, including all four PointWise tasks, missing-target navigation, and a 995-token prompt. Its log is `ai-ml/.cache/qwen/measurements/2026-12-12T01-00-30-665Z/probe.jsonl`. The pretrained model fenced its valid minimal JSON, returned the wrong shape for action planning, and selected the misleading control in the missing-target case. These outputs remain visible in the raw logs.

| Installed MV3 measurement | Result |
| --- | ---: |
| Cold initialization | 22.00 s at 2.195 GB peak physical RAM increase |
| Steady state before generation | 1.852 GB |
| Peak during inference | 2.490 GB |
| Minimal cold / warm generation | 3.660 s / 1.463 s |
| Warm minimal after task suite | 1.539 s |
| 995-token navigation | 13.006 s |
| Physical RAM increase after session release | 0.660 GB |
| Model and required runtime extension projection | 1.247 GB |

The memory figures are Windows available-physical deltas from an idle Chrome baseline, sampled about every 100 ms. Commit and shared GPU counters are separate. The pre-fix source and graph snapshot are under `ai-ml/.cache/qwen/recovery-pre-blockers/`.

A fresh installed profile generated the same exact 13 IDs as the CPU reference and returned byte-identical output on three consecutive 995-token requests (15.20 s, 12.48 s, and 14.00 s). Its peak was 2.252 GB. After the three requests, physical use sampled at 1.6 seconds after cleanup was 2.062, 2.054, and 2.168 GB, then fell to 0.526 GB after releasing the session. The repeat log is `ai-ml/.cache/qwen/measurements/2026-12-12T01-05-01-062Z/probe.jsonl`.

The preserved build is `ai-ml/.cache/qwen/pretrained-mv3-2.49gb/build/`. The adjacent snapshot manifest records every asset hash and the reassembled weight SHA-256. Pass that build to `run.mjs --build` with the installed Chrome, JSPI, stable graph, and asynchronous logits options below to rerun it independently of the development harness.

## Reproduce

Prepare the existing pinned ORT and original external-data Qwen files first. Generate the stable graph beside the original graph and stage the harness. Run the tests one at a time.

```powershell
$model = 'ai-ml/.cache/qwen/browser/models/qwen2.5-1.5b-instruct-external'
python ai-ml/qwen/export/optimize_browser_graph.py $model --stable-norm
python ai-ml/qwen/export/make_loader_fixture.py ai-ml/.cache/qwen/browser/fixture
node ai-ml/qwen/browser/stage.mjs --split-weights
$chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
node ai-ml/qwen/browser/run.mjs $chrome --install --jspi --loader-fixture
node ai-ml/qwen/browser/run.mjs $chrome --install --jspi --sharded --stable-norm --async-logits
node ai-ml/qwen/browser/run.mjs $chrome --install --jspi --sharded --stable-norm --async-logits --repeat-long
```

The full probe can exit with an output-check failure because strict PointWise JSON is scored separately from the numerical comparison and successful offline execution. Only the isolated AI/ML harness and exporter were used.
