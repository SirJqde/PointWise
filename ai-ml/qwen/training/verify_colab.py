"""Validate the installed Colab environment and the unpacked bundle before using the GPU."""
from hashlib import file_digest
import json
import importlib
from importlib.metadata import version
import platform
import subprocess
import sys
from pathlib import Path

from train_qlora import MODEL, REVISION, read_data

root = Path(__file__).resolve().parent
bundle_root = root.parent
if sys.version_info[:2] != (3, 12) or sys.platform != "linux" or platform.machine() != "x86_64":
    raise RuntimeError("The dependency lock requires Linux x86-64 and Python 3.12")
for name, expected in json.loads((bundle_root / "bundle-sha256.json").read_text(encoding="utf-8")).items():
    with (bundle_root / name).open("rb") as file:
        if file_digest(file, "sha256").hexdigest() != expected:
            raise ValueError(f"Bundle member differs from its SHA-256: {name}")
packages = {
    "accelerate": "accelerate", "bitsandbytes": "bitsandbytes", "datasets": "datasets",
    "huggingface-hub": "huggingface_hub", "Jinja2": "jinja2", "jsonschema": "jsonschema",
    "numpy": "numpy", "pandas": "pandas", "pyarrow": "pyarrow", "torch": "torch",
    "peft": "peft", "safetensors": "safetensors", "tokenizers": "tokenizers", "transformers": "transformers",
}
for line in (root / "requirements.txt").read_text(encoding="ascii").splitlines():
    if line and not line.startswith("#"):
        name, expected = line.split("==")
        actual = version(name)
        if (actual.split("+", 1)[0] if name == "torch" else actual) != expected:
            raise RuntimeError(f"{name}: expected {expected}, found {version(name)}")
        importlib.import_module(packages[name])
subprocess.run([sys.executable, "-m", "pip", "check"], check=True)
import torch
from transformers import Qwen2ForCausalLM, Trainer  # Verify lazy training imports.

if (torch.version.cuda != "12.8" or not torch.cuda.is_available() or torch.cuda.device_count() != 1
        or torch.cuda.get_device_capability(0) != (7, 5) or "T4" not in torch.cuda.get_device_name(0)):
    raise RuntimeError("The bundle requires the PyTorch CUDA 12.8 wheel and one CUDA-visible NVIDIA Tesla T4")
check = torch.ones((8, 8), device="cuda", dtype=torch.float16)
if not torch.equal(check @ check, torch.full_like(check, 8)):
    raise RuntimeError("CUDA FP16 device preflight failed")
read_data(root.parent / "data")
print(f"Bundle and installed dependencies verified for {MODEL}@{REVISION} on {torch.cuda.get_device_name(0)}")

