# PointWise QLoRA on Colab

For a live notebook with Gemma and its LoRA adapter already loaded, use the [live Colab entry point](#reuse-the-running-colab-notebook). The CLI below is for a separate, empty runtime.

The script uses the Unsloth distribution of Gemma 4 E2B Instruct on a Tesla T4. It loads the checkpoint in 4-bit, uses FP16 mixed precision with FP32 trainable adapters, and keeps BF16 and TF32 disabled. It uses text-only rank 16 LoRA with alpha 32, gradient checkpointing, 2048 maximum tokens, batch size 1, accumulation 8, learning rate 1e-4, and one full epoch. The smoke run makes two optimizer updates. [Unsloth Gemma 4 training guide](https://unsloth.ai/docs/models/gemma-4/train)

1. Copy this checkout's ai-ml/data and ai-ml/training folders to Google Drive under My Drive/PointWise/ai-ml. The three JSONL files and manifest.json must arrive together. In Colab, select **Runtime → Change runtime type → T4 GPU**.
2. In the configured runtime, use the existing Unsloth installation if it supports Gemma 4. Work in a fresh runtime process for this script to create and verify its own adapter. If starting from an unconfigured runtime, install with the cell below and restart the session before proceeding.

```python
%pip install -U unsloth jsonschema
```

3. Mount Drive and resolve the exact model revision in a notebook cell. For a later reproducible run, reuse the SHA recorded in provenance.json.

```python
from google.colab import drive
from huggingface_hub import model_info

drive.mount("/content/drive")
ROOT = "/content/drive/MyDrive/PointWise"
OUT = f"{ROOT}/ai-ml/training/checkpoints/phase2-t4-01"
REV = model_info("unsloth/gemma-4-E2B-it").sha
print(REV)
```

4. Run the smoke stage in its own cell. This call can fetch model weights in Colab. Wait until it exits successfully and writes smoke/passed.json.

```python
!python "{ROOT}/ai-ml/training/train_qlora.py" smoke --data "{ROOT}/ai-ml/data" --output "{OUT}" --revision "{REV}"
```

5. In the same package environment and with the same model revision, run the one-epoch stage. Each stage writes a new subdirectory. Choose a fresh OUT if retrying a failed run.

```python
!python "{ROOT}/ai-ml/training/train_qlora.py" train --data "{ROOT}/ai-ml/data" --output "{OUT}" --revision "{REV}"
```

Both stages verify the actual Gemma non-thinking chat template for all 500 examples before optimization. Only the JSON answer and assistant end-of-turn token contribute to loss. The script checks loss, gradients and adapter weights for non-finite values, and writes sequence lengths, provenance, trainer state, rolling checkpoints, the final adapter and tokenizer. Validation loss is recorded before and after training and during training every ten updates, or every update in smoke mode.

The before and after reports use the same greedy generation settings, prompts and response cap. Smoke compares four validation examples, one per task. The full run compares all 50 independent test cases using the base model with the adapter disabled, then the trained adapter. Reports include strict JSON, schema, task-specific structural or label checks, and raw text. Review instructions, sensitive guidance, clarification wording and plan quality manually. Use validation for iteration and reserve the test comparison for the fixed run.

Colab GPU execution, resulting loss and generation metrics, adapter export to ONNX, and browser inference have yet to be verified.

## Reuse the running Colab notebook

For an already loaded model and adapter, use live_colab.py in the same Python
process. Copy the data and training directories to the mounted Drive checkout.
Run this in the live notebook cell with its existing model and tokenizer:

```python
import sys
ROOT = "/content/drive/MyDrive/PointWise"
sys.path.insert(0, f"{ROOT}/ai-ml/training")
from live_colab import run_live

report = run_live(
    model, tokenizer, f"{ROOT}/ai-ml/data",
    f"{ROOT}/ai-ml/training/checkpoints/live-t4-01",
    budget_minutes=120,
)
```

The loaded model's recorded Hub commit is captured automatically. Supply
base_revision with the exact original load SHA if the loader did not retain it.
A live run preflights prompt and assistant token boundaries, then measures
throughput, finite loss and gradients, and peak GPU memory during the first two
optimizer updates. Those updates count toward the same epoch. The run saves
smoke.json and the step-2 adapter, then continues to the time budget or 50
updates. It saves step-10, step-25, and step-50 adapters when reached, plus the
final adapter, tokenizer, revision, and training metadata.

Before and after use the same eight validation cases and greedy settings.
The independent test set is checked for token compatibility and excluded from
model evaluation during this run. Use a fresh output name for a fresh run.
