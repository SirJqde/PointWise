# Gemma 4 E2B in Chrome MV3

The [Hugging Face reference](https://huggingface.co/blog/transformersjs-chrome-extension) runs text-generation with onnx-community/gemma-4-E2B-it-ONNX, dtype q4f16 and device webgpu. Its [package](https://github.com/nico-martin/gemma4-browser-extension/blob/main/package.json) declares Transformers.js ^4.2.0. Start with the exact 4.2.0 release and its matching ONNX Runtime Web 1.26.0-dev.20260416-b7804b056c distribution.

For text, stage the following under browser/models/gemma-4-E2B-it-ONNX, preserving the layout from a single model revision:

- Model configuration, generation configuration, tokenizer JSON and tokenizer configuration, chat template, and processor metadata if provided.
- onnx/embed_tokens_q4f16.onnx and onnx/embed_tokens_q4f16.onnx_data.
- onnx/decoder_model_merged_q4f16.onnx and onnx/decoder_model_merged_q4f16.onnx_data.

The [ONNX directory](https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX/tree/main/onnx) lists about 1.59 GB of embedding data and 1.52 GB of decoder data. Budget roughly 3.11 GB for those weights, plus small graphs and metadata. Vision and audio graphs are outside the text path. Runtime memory includes additional model buffers, activations and KV cache. A fully bundled copy of the published q4f16 artifact is above the [Chrome Web Store's 2 GB package limit](https://developer.chrome.com/docs/webstore/publish). For store distribution, validate a smaller export or provision model data separately from the extension package. Inference can still run offline after provisioning.

Stage the Transformers.js browser ESM build as browser/runtime/transformers.web.js, along with its matching ONNX Runtime Web loader modules and WASM assets. Keep any emitted chunks alongside the runtime entry and preserve their relative paths. Vendor executable JS and WASM in the extension. The test disables remote model loading, sets ONNX Runtime's WASM paths to the extension origin and restricts script and connection sources in the MV3 CSP. The CSP allows wasm-unsafe-eval for local WebAssembly. There are no host permissions.

Load browser/ as a separate unpacked extension, then open chrome-extension://EXTENSION_ID/smoke.html. Use the button to check for WebGPU shader-f16 and run a one-prompt text generation. The first timing includes model setup. The source can be syntax-checked before provisioning, but model loading, inference and real device memory limits require the staged artifacts.

## Production integration gate

The current LocalSlmAdapter prefers an injected runner, then Chrome LanguageModel, then offscreen messaging. The offscreen host exposes registerLocalSlmHandler and has no engine by default. Model registry defaults to Gemini for missing or unknown provider IDs. For the local-only production path, explicitly select Gemma, wire the host handler or an explicit runner, and fail visibly on missing model, runtime or WebGPU. Bypass the LanguageModel branch and reject missing or unknown provider settings on that path. Test with a mocked LanguageModel and Gemini transport that throw on use. Verify offline operation and extension lifecycle recovery before switching production behavior.

## Offline smoke probe and PointWise samples

Full-model browser tests are paused while investigating Chrome out-of-memory
crashes. The smoke page is inert, including its old capability query. Use the
independent diagnostics in diagnostics/ for model-free testing.

From the checkout root:

```powershell
node ai-ml/export/stage-browser.mjs
powershell -NoProfile -ExecutionPolicy Bypass -File ai-ml/export/provision.ps1 runtime
powershell -NoProfile -ExecutionPolicy Bypass -File ai-ml/export/provision.ps1 model
node ai-ml/export/check-browser-assets.mjs
node --test ai-ml/export/test-browser.mjs
```

Provisioning uses the base community revision
6f21c99d7e18237f8d2ce92aadfdbfeba877f63a and only the q4f16 text sessions.
The Transformers.js browser ESM has bare ONNX Runtime imports. Provisioning
binds both to the same vendored ORT Web module so Chrome can resolve them
locally and use its Tensor class consistently. No CDN is used.

With the unpacked extension loaded, disconnect network access and open
chrome-extension://bdlopcfccldmapiblfhgdaiicjelmina/smoke.html. Run the startup
probe once, then run it again in the same tab to measure session reuse.
The sample selector runs PointWise prompts for all four tasks. The JSON reports
include load time, generation time, prompt and output tokens, and JS heap
readings where Chrome exposes them. JS heap excludes GPU memory. Use separate
OS measurements for process RAM and dedicated/shared GPU memory.
Cold runs also report adapter discovery, runtime import, and model session
creation separately. Compare first-token time and remaining decode time on
the cold and warm runs. First-token time includes prefill and can include
one-time GPU compilation. For a longer prompt, use the nav-apply sample in
the same tab. A response rejected by the navigation guard still carries timing.

The headless test harness accepts an installed Chromium binary and either
capability or generate. It opens a fresh isolated profile, suppresses DNS
resolution, and logs the outcome of the packaged extension. Hardware support
in a headed user session can differ from the headless environment.

```powershell
node ai-ml/export/run-browser-probe.mjs 'C:/path/to/chromium/chrome.exe' capability
node ai-ml/export/run-browser-probe.mjs 'C:/path/to/chromium/chrome.exe' generate
```

## Fine-tuned export

The Soverius model card documents keeping the pinned community decoder graph
and embedding data byte-identical and requantizing 240 decoder MatMulNBits
matrices with asymmetric int4 and block size 32. Wolfmanfx likewise reports
240 replacements from 275 logical MLX adapters and describes testing on
headed Chrome. These are precedents for preserving the graph, not a source of
PointWise weights. [Soverius model card](https://huggingface.co/soverius-ai/gemma-4-E2B-it-A2UI-Express-ONNX)
[Wolfmanfx model card](https://huggingface.co/wolfmanfx/gemma-4-E2B-it-A2UI-Express-ONNX)
[Pinned community graph](https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX/tree/6f21c99d7e18237f8d2ce92aadfdbfeba877f63a)

For the prototype, start with patch_q4.py. The mapping accounts for PEFT
linear weights in [out, in] orientation and ONNX MatMul weights in [K, N].
It computes the FP32 delta B @ A times alpha/r, then requantizes after
transposition. It also combines gate and up projections in their fused ONNX
order, using the original base matrix for either unadapted half. It fails if
a projection is missing, the base revision differs, the quantized layout
mismatches, or requantizing an unmodified base matrix does not match the
pinned bytes. It never drops unmatched tensors or adds a delta directly to
packed int4 or bitsandbytes NF4. Patch output is a fresh directory. The original
decoder graph and embedding session remain byte-identical. Use the export
machine's existing full-precision Hub snapshot; no download is initiated.

```powershell
$onnx = 'ai-ml/export/browser/models/gemma-4-E2B-it-ONNX'
python ai-ml/export/patch_q4.py $onnx
python ai-ml/export/patch_q4.py $onnx --adapter path/to/pointwise-adapter
python ai-ml/export/patch_q4.py $onnx --adapter path/to/pointwise-adapter --base path/to/snapshots/EXACT_SHA --base-revision EXACT_SHA
python ai-ml/export/patch_q4.py $onnx --adapter path/to/pointwise-adapter --base path/to/snapshots/EXACT_SHA --base-revision EXACT_SHA --output path/to/pointwise-onnx
```

Graph inspection and adapter mapping need onnx. Requantization uses NumPy,
ml-dtypes and the ONNX Runtime quantizer. Safetensors inputs are read one
matrix at a time with memory mapping.
The command with a base snapshot and no output verifies quantized base bytes
and adapter tensor compatibility without creating a second ONNX artifact.
Use base_model and base_revision from pointwise_metadata.json. The ONNX
repository commit is a separate identifier.
When the training checkpoint was already quantized, keep its commit as
--base-revision and pass the known full-precision snapshot commit separately
as --source-revision. The parity gate verifies that the candidate source
reproduces the pinned ONNX decoder's bytes before advancing.
Requantization adds the ONNX Runtime quantization package and its onnx-ir
dependency. Keep the version used for a successful conversion with the
export provenance. Test ground-truth and generated outputs for both the base
and patched artifacts in the same browser session configuration before
accepting the export.

The conventional fallback is merge_checkpoint.py with the same existing base
snapshot and PointWise adapter. Its output is an ordinary Hugging Face merged
checkpoint. A browser export still needs an E2B exporter that reproduces the
two-session embedding/decoder interface, shared KV layout and q4f16 WebGPU
operator support. A generic Optimum text-generation export alone does not
verify those conditions. [Community conversion discussion](https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX/discussions/3)

```powershell
python ai-ml/export/merge_checkpoint.py path/to/snapshots/EXACT_SHA path/to/pointwise-adapter path/to/merged-checkpoint
```

## Isolated side-panel prototype

The copied extension preserves the PointWise UI, Core and contracts. Its
isolated registry sends original task inputs to the offscreen Gemma handler
and rejects other providers explicitly. Completion in the prototype uses
the existing manual UI until a workflow can supply independently verified
completion. No production extension files are changed.

```powershell
node ai-ml/export/stage-prototype.mjs --pretrained
node --test ai-ml/export/test-prototype.mjs
node ai-ml/export/stage-prototype.mjs path/to/pointwise-onnx
```

The pretrained build lives at ai-ml/.cache/pointwise-webgpu-pretrained.
The fine-tuned build lives at ai-ml/.cache/pointwise-webgpu. Stage into a new
directory and load the appropriate directory as an unpacked extension only
after integration approval. In its existing Settings select Local SLM.
Inference stays offline. Government portal discovery and navigation can
still use the copied extension's existing official portal permissions.

Local graph inspection and the synthetic quantizer test used ONNX 1.23.2,
ONNX Runtime Python 1.32.0 and onnx-ir 1.2.0. The pinned graph contains
242 compatible MatMulNBits nodes, including 35 fused gate/up nodes and 15
each of K and V projections. This checked the exact downloaded decoder's
layout, not an adapter conversion.

## Controlled memory diagnostics

The original q4f16 model files remain byte-identical. The pinned
Transformers.js build applies two local changes when PointWise enables its
loading hook. It reads each external-data file into one exact-length buffer
and waits for the current ONNX session to finish before fetching the next
session. The temporary file buffer is released from the JS session options
after initialization. ORT still needs native and GPU allocations.

Reuse the profile from the successful model-free headed FP16 probe:

```powershell
$chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$profile = 'ai-ml/.cache/webgpu-diagnostics/2026-12-11T20-30-40-353Z-headed/profile'
node ai-ml/export/diagnostics/run-webgpu.mjs $chrome headed weights-tokenizer $profile
node ai-ml/export/diagnostics/run-webgpu.mjs $chrome headed weights-embedding $profile
node ai-ml/export/diagnostics/run-webgpu.mjs $chrome headed weights-sessions $profile
```

The tokenizer stage serves only metadata and runtime. The embedding stage
serves only the embedding model, and the sessions stage adds the decoder.
None generates text. Run each stage only after its predecessor passes.
Weight stages require 8 GiB of Windows commit headroom and 4 GiB of
available physical RAM before Chrome starts. The harness stops its own Chrome
process if sampled commit headroom falls below 2.5 GiB while loading. These
are conservative diagnostic gates. Use the persisted stage and memory
samples to assess peak use before resuming inference.

## Colab adapter intake

Copy the completed adapter directory under ai-ml/trained/ and run:

```powershell
python ai-ml/export/inspect-trained.py ai-ml/trained/adapter
```

Intake reads the training and PEFT metadata, checks the safetensors header and
reports exact-revision snapshots already cached. It does not download files.
Use the reported full-precision snapshot with the byte-parity command above.
If the recorded repo is a quantized distribution, identify its full-precision
upstream revision from provenance before attempting parity. Preserve both
the original ONNX folder and a separate output directory for the converted
artifact.
