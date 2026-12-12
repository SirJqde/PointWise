# Qwen browser feasibility on Windows

**The 3 GB incremental physical-memory gate failed on the tested Intel Xe-LPG system.** Chrome exposed hardware WebGPU with `shader-f16` and loaded the local Qwen tokenizer. The pinned community q4f16 variant uses one 1,221,878,940-byte inline decoder graph with 196 symmetric weight-only 4-bit projections, FP16 scales and 56 FP32 past/present KV tensors on each side of the session.

The probes used installed Chrome with network DNS blocked and a loopback server that served only the staged extension assets. LM Studio was checked and unloaded before both model runs. The workspace Chromium executable was blocked by its Windows renderer sandbox, so full MV3 execution remains unverified.

| Observed while loading | Inline published graph | Byte-verified external-data repack |
| --- | ---: | ---: |
| Session ready | Gate stopped initialization | 6,993 ms including runtime/tokenizer setup |
| System physical RAM increase at the stop sample | 3.37 GB | 5.20 GB |
| Chrome private resident increase from its baseline | 3.85 GB | 3.65 GB |
| Chrome shared GPU allocation increase from its baseline | 0.014 GB | 1.84 GB |
| System commit increase at the stop sample | 3.96 GB | 6.06 GB |
| Chrome private commit increase from its baseline | 3.95 GB | 3.72 GB |
| Full package projection, uncompressed | 1.254 GB | 1.255 GB |

System physical use is the change in Windows available RAM, sampled at one-second intervals. The inline probe captured its system baseline just before Chrome startup. The external probe captured its baseline after Chrome settled and before loading model assets. The process-tree private working set and GPU shared bytes are separate counter samples and are never added to system physical RAM. The stop sample is a sampled lower bound on the maximum over the aborted run. The system counter may also reflect other host activity. Neither probe reached generation, so steady state, prefill, decode, cleanup and cold/warm request latency remain unmeasured. The external variant detached 1,220,770,816 bytes of temporary JS weight storage after initialization, then exceeded the budget before the first request.

The package projection includes the current extension source, vendored Transformers.js and ORT Web assets, and a single model variant. The diagnostic directory contains both models for testing. Measurements and task lookups stay local. The final adapter budget must be rechecked on the eventual export.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ai-ml/qwen/provision.ps1
node ai-ml/qwen/browser/stage.mjs
node ai-ml/qwen/browser/run.mjs 'C:/Program Files/Google/Chrome/Application/chrome.exe' --loopback --capability
```

The `--capability` probe ends after local tokenizer setup. The full probe drops that option and checks LM Studio and Windows headroom before proceeding. `--external` selects the locally repacked graph. See `results/` for the original samples and `../export/README.md` for preparation of an adapter export.
