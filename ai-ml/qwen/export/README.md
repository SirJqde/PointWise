# Export the selected Qwen adapter

The export uses the preserved **2.49 GB offline MV3 baseline** under `ai-ml/.cache/qwen/pretrained-mv3-2.49gb/`. Its build assets, SHA-256 manifest and measurement logs are kept together. Stage the Colab download's `train/selected-adapter/` with its metadata. The exported weights come from the validation-selected adapter.

The exporter verifies the standard Qwen upstream BF16 hash and the adapter hash. For each of the 196 LoRA projections it checks that zero-adapter quantization reproduces the exact baseline bytes, merges the FP32 LoRA delta into the original projection, then repacks it as symmetric block-32 int4 with FP16 scales. The immutable graph retains the shared FP16 embedding shards, final-token vocabulary projection, and all 57 FP32 RMS norms. The isolated candidate copies the tested Transformers.js 4.2.0 and ONNX Runtime Web 1.29.0 JSPI assets and the verified MV3 harness with byte-range loading and asynchronous WebGPU readback.

## Run after Colab

Run from the checkout root with a Python 3.11 or 3.12 environment on the export machine. Model weights are read one projection at a time. Reserve about 6 GB free disk for the pinned input, native ONNX export, and staged MV3 weights. Skip the download when the exact upstream file is already available.

```powershell
python -m venv ai-ml/.cache/qwen/export-env
$py = 'ai-ml/.cache/qwen/export-env/Scripts/python.exe'
& $py -m pip install numpy==2.4.6 ml-dtypes==0.7.0 onnx==1.23.2 onnxruntime==1.32.0 onnx-ir==1.2.0 safetensors==0.8.0 huggingface-hub==0.36.2
& $py -m pip check
$weights = & $py -c "from huggingface_hub import hf_hub_download; print(hf_hub_download('Qwen/Qwen2.5-1.5B-Instruct','model.safetensors',revision='989aa7980e4cf806f80c7fef2b1adb7bc71aa306'))"
$base = Split-Path $weights
$baseline = 'ai-ml/.cache/qwen/pretrained-mv3-2.49gb'
$adapter = 'path/to/extracted/train/selected-adapter'
$export = 'ai-ml/.cache/qwen/selected-adapter-export'
& $py ai-ml/qwen/export/export_selected.py $baseline --base $base --adapter $adapter --output $export
```

The exporter creates these paths in a fresh output directory.

- `native/onnx/model_q4f16.onnx` and its external sidecar for native ONNX Runtime validation.
- `build/` for an isolated unpacked MV3 candidate that loads the packaged 16 MiB weight chunks directly.
- `pointwise_export.json` with adapter, graph, runtime, and individual asset hashes. Keep this file with the evaluation reports outside the extension.

The browser harness uses the same case fixtures and 3 GB guard as the pretrained baseline. The graph is already optimized, so the command uses the default graph name.

```powershell
$chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
node ai-ml/qwen/browser/run.mjs $chrome --build "$export/build" --install --jspi --async-logits
```

Stage the PointWise source and admitted Step 50 model assets as a separate unpacked extension and upload ZIP.

```powershell
& $py ai-ml/qwen/export/stage_pointwise.py $export ai-ml/.cache/qwen/pointwise-qwen-t4-run-02-r2
```

In Chrome, load `ai-ml/.cache/qwen/pointwise-qwen-t4-run-02-r2/extension` as an unpacked extension. Select **Primary** for Qwen independently, **LM Studio** for Gemma independently, or **Auto** to allow Gemma on provider failure. Valid uncertainty returns to the existing Stage 2 navigation flow. Inspect the extension worker console for provider names and fallback reason codes. The staged ZIP is `ai-ml/.cache/qwen/pointwise-qwen-t4-run-02-r2/PointWise-Qwen.zip`.

The Step 50 candidate generated offline and matched native ONNX on the complete cold reference continuation. The isolated harness peaked at 2.69 GB of incremental physical RAM. The full PointWise cold plan run peaked at 3.65 GB, above the release limit. The verified Qwen demonstration used the new student bus pass request with Gemma unloaded. For renewal, Qwen chose the wrong existing button. Gemma selected the correct renewal button. These results block a production cutover.

Use the `probe.jsonl` path printed by that run to replay the exact cold prompt in native CPU ONNX Runtime. Run after Chrome finishes. The reference tool compares greedy tokens and saves the early embedding, hidden state, logits, and KV samples for diagnosis.

```powershell
$browserLog = 'path/to/measurement/probe.jsonl'
& $py ai-ml/qwen/export/reference_steps.py "$export/native/onnx/model_q4f16.onnx" --browser-log $browserLog --output "$export/native-check.npz"
```

Before a production cutover, verify fine-tuned task and missing-target accuracy, repeated warm requests, offline loading, and memory on the exported weights. Use `audit_release.py` on the eventual upload ZIP with the matching export manifest. The unpacked diagnostic build includes test fixtures and serves as verification input. The earlier generic Optimum scripts remain available for development.

