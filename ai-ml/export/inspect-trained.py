"""Validate a completed PointWise adapter and find its exact local base snapshot."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import struct
import sys

from patch_q4 import adapter_pairs, destination, verify_config


def safetensors_index(file):
    with file.open("rb") as stream:
        length, = struct.unpack("<Q", stream.read(8))
        if not 0 < length <= 16 * 1024**2 or length >= file.stat().st_size - 8:
            raise ValueError("Invalid safetensors metadata length")
        return json.loads(stream.read(length))


def cache_roots(explicit):
    home = Path(os.environ.get("HF_HOME", Path.home() / ".cache" / "huggingface"))
    return list(dict.fromkeys([
        *explicit,
        Path(os.environ.get("HF_HUB_CACHE", os.environ.get("HUGGINGFACE_HUB_CACHE", home / "hub"))),
        home / "hub", Path.home() / ".cache" / "huggingface" / "hub"
    ]))


def inspect(adapter, roots):
    metadata = json.loads((adapter / "pointwise_metadata.json").read_text(encoding="utf-8"))
    config = json.loads((adapter / "adapter_config.json").read_text(encoding="utf-8"))
    scale = verify_config(config)
    model = metadata.get("base_model")
    revision = metadata.get("base_revision")
    if not isinstance(model, str) or not re.fullmatch(r"[\w.-]+/[\w.-]+", model):
        raise ValueError("Training metadata must contain its Hub base repo ID")
    if config.get("base_model_name_or_path") != model:
        raise ValueError("PEFT configuration and training metadata disagree on the base model")
    if not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("Training metadata must contain the loaded base commit SHA")
    file = adapter / "adapter_model.safetensors"
    entries = {key: value for key, value in safetensors_index(file).items() if key != "__metadata__"}
    pairs = adapter_pairs(entries)
    for module, pair in pairs.items():
        tensors = [entries[pair[key]] for key in ("A", "B")]
        if any(tensor["dtype"] not in {"F16", "BF16", "F32"} or len(tensor["shape"]) != 2 for tensor in tensors):
            raise ValueError(f"Unexpected adapter dtype or rank: {module}")
        if tensors[0]["shape"][0] != 16 or tensors[1]["shape"][1] != 16:
            raise ValueError(f"Adapter rank mismatch: {module}")

    candidates = [root / ("models--" + model.replace("/", "--")) / "snapshots" / revision for root in roots]
    snapshots = []
    for path in candidates:
        if (index := path / "model.safetensors.index.json").is_file():
            names = set(json.loads(index.read_text(encoding="utf-8"))["weight_map"].values())
        else:
            names = {"model.safetensors"}
        if all(Path(name).name == name and (path / name).is_file() for name in names):
            # Loading only config and safetensors headers catches a cached 4-bit checkpoint
            # without mapping any weights into the Python process.
            base_config = json.loads((path / "config.json").read_text(encoding="utf-8"))
            if base_config.get("quantization_config"):
                continue
            snapshots.append({"path": str(path), "weight_bytes": sum((path / name).stat().st_size for name in names)})
    with file.open("rb") as stream:
        digest = hashlib_file(stream)
    return {
        "adapter": str(adapter), "adapter_sha256": digest, "scale": scale, "optimizer_step": metadata.get("optimizer_step"),
        "base_model": model, "base_revision": revision, "adapted_modules": len(pairs),
        "onnx_mapped_matrices": len({destination(module) for module in pairs}),
        "cached_full_precision_snapshots": snapshots, "cache_locations_checked": [str(path) for path in candidates]
    }


def hashlib_file(stream):
    digest = sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(chunk)
    return digest.hexdigest()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("adapter", type=Path, help="PointWise adapter directory")
    parser.add_argument("--cache", action="append", type=Path, default=[], help="Additional Hugging Face Hub cache root")
    args = parser.parse_args()
    try:
        print(json.dumps(inspect(args.adapter, cache_roots(args.cache)), indent=2))
    except (OSError, ValueError, KeyError, struct.error) as error:
        sys.exit(str(error))
