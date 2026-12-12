# PointWise Qwen Colab training

Upload `PointWise-Qwen-Colab.zip` to **My Drive/PointWise** and select **T4 GPU** in Colab. Cell 2 installs an isolated Python 3.12 environment under `/content` while the Colab notebook kernel stays on Python 3.13. The existing lock still installs PyTorch 2.8.0 with CUDA 12.8. The reported NVIDIA 580.82.07 driver supports that runtime through CUDA backward compatibility. Allow about 12 GB free under `/content`, 1 GB on Drive, and internet access to PyPI, GitHub for managed Python, and Hugging Face. [NVIDIA driver compatibility](https://docs.nvidia.com/datacenter/tesla/drivers/latest/cuda-toolkit-driver-and-architecture-matrix.html)

The trainer uses standard `Qwen/Qwen2.5-1.5B-Instruct` at `989aa7980e4cf806f80c7fef2b1adb7bc71aa306`. It verifies the SHA-256 of the upstream BF16 safetensors, loads the base in NF4, and keeps the existing QLoRA recipe. The same frozen NF4 base is used in the pretrained and adapted evaluations. The 400/50/50 split, 44 train uncertainty examples, Qwen-native template, assistant-only labels, and EOS checks are enforced. [Pinned upstream checkpoint](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct/tree/989aa7980e4cf806f80c7fef2b1adb7bc71aa306)

Paste each block into a separate Colab cell and run them in order. A failed cell raises an error. Continue once it passes.

## 1. Mount Drive and unpack

```python
from google.colab import drive, files
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import os, platform, shutil, subprocess, sys

assert sys.platform == "linux" and platform.machine() == "x86_64"
gpus = subprocess.check_output(
    ["nvidia-smi", "--query-gpu=name,driver_version,memory.total", "--format=csv,noheader"],
    text=True,
).splitlines()
assert len(gpus) == 1 and "T4" in gpus[0], f"Select one T4 GPU, found {gpus}"
print(f"Notebook Python {platform.python_version()} | {gpus[0]}")
assert shutil.disk_usage("/content").free >= 12_000_000_000, "Free at least 12 GB under /content"

drive.mount("/content/drive")
PROJECT = Path("/content/drive/MyDrive/PointWise")
ROOT = Path("/content/pointwise-qwen")
OUT = PROJECT / "qwen-t4-run-01"
with ZipFile(PROJECT / "PointWise-Qwen-Colab.zip") as bundle:
    bundle.extractall(ROOT)
```

## 2. Create the Python 3.12 environment and verify the bundle

```python
BOOT = Path("/content/pointwise-qwen-bootstrap")
VENV = Path("/content/pointwise-qwen-venv312")
UV = str(BOOT / "uv-tool/bin/uv")
TRAIN_ENV = {key: value for key, value in os.environ.items() if key not in {"PYTHONHOME", "PYTHONPATH"}}
TRAIN_ENV.update(PYTHONNOUSERSITE="1", UV_PYTHON_INSTALL_DIR=str(BOOT / "python"),
                 UV_CACHE_DIR=str(BOOT / "uv-cache"))

if not Path(UV).is_file():
    subprocess.run([sys.executable, "-m", "pip", "--isolated", "install",
                    "--index-url", "https://pypi.org/simple", "--only-binary=:all:", "--no-deps",
                    "--target", str(BOOT / "uv-tool"), "uv==0.13.14"], env=TRAIN_ENV, check=True)
PY = str(VENV / "bin/python")
if not Path(PY).is_file():
    subprocess.run([UV, "--no-config", "python", "install", "3.12", "--no-bin"], env=TRAIN_ENV, check=True)
    subprocess.run([UV, "--no-config", "venv", "--managed-python", "--python", "3.12", "--seed", str(VENV)],
                   env=TRAIN_ENV, check=True)
subprocess.run([PY, "-c", "import sys; assert sys.version_info[:2] == (3, 12) and sys.prefix != sys.base_prefix; "
                "print(sys.executable, sys.version)"], env=TRAIN_ENV, check=True)
subprocess.run([PY, "-m", "pip", "install", "--index-url", "https://pypi.org/simple",
                "--no-cache-dir", "--only-binary=:all:", "--require-hashes", "-r",
                str(ROOT / "training/requirements-linux-py312.lock")], env=TRAIN_ENV, check=True)
subprocess.run([PY, str(ROOT / "training/verify_colab.py")], env=TRAIN_ENV, check=True)

def step(mode, *args):
    subprocess.run([PY, "-u", str(ROOT / "training/train_qlora.py"), mode,
                    "--output", str(OUT / "preflight" if mode == "preflight" else OUT),
                    *map(str, args)], env=TRAIN_ENV, check=True)

step("preflight", "--tokenizer", ROOT / "tokenizer")
```

## 3. Run the CUDA smoke test

```python
step("smoke")
assert (OUT / "smoke/passed.json").is_file()
```

This validates the upstream weights and runs two finite FP16 optimizer updates on a bounded sample. The trainer checks gradients, adapter weights, validation loss, and that the scaler completed both updates.

## 4. Run full training and select the adapter

```python
step("train")
print((OUT / "train/selection.json").read_text())
```

The trainer first evaluates the pretrained checkpoint on the full validation split. It trains one epoch and saves adapters at steps 2, 10, 25, and 50. The selected adapter is the saved step with the lowest full-validation assistant-only loss. Ties go to the earlier step. All intermediate adapters remain in Drive. Use a fresh `OUT` if you need to restart smoke or training from scratch.

## 5. Evaluate the selected checkpoint on the independent test set

```python
step("test")
assert (OUT / "test/completed.json").is_file()
```

This reloads the chosen adapter from disk, validates its SHA-256, and runs the original pretrained and selected weights against all 50 test records. The reports include raw generated text, strict JSON and schema checks, navigation target and status accuracy, missing-target uncertainty, and latency. Selection is already frozen from validation when this cell runs.

## 6. Download the selected adapter and reports

```python
assert (OUT / "test/completed.json").is_file()
result_zip = PROJECT / f"{OUT.name}-adapter-and-reports.zip"
reports = [p for directory in ("preflight", "smoke", "train", "test")
           for p in (OUT / directory).glob("*.json")]
adapter = [p for p in (OUT / "train/selected-adapter").rglob("*") if p.is_file()]
with ZipFile(result_zip, "w", compression=ZIP_DEFLATED, compresslevel=3) as archive:
    for path in sorted(reports + adapter):
        archive.write(path, path.relative_to(OUT))
print(result_zip)
files.download(str(result_zip))
```

Outputs stay in `/content/drive/MyDrive/PointWise/qwen-t4-run-01/`. The download is also saved as `My Drive/PointWise/qwen-t4-run-01-adapter-and-reports.zip`. Extract `train/selected-adapter/` with its `pointwise_metadata.json` for ONNX export. The individual checkpoints are under `train/adapter-step-{2,10,25,50}/` in Drive.
