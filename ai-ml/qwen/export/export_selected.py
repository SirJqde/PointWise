"""Merge a PointWise Qwen adapter and repack only its trained projections into the verified MV3 graph."""
import argparse
from collections import Counter
from hashlib import file_digest, sha256
from importlib.metadata import version
import json
from pathlib import Path
import re
from shutil import copyfile
import sys
from tempfile import TemporaryDirectory

import ml_dtypes
import numpy as np
import onnx
from onnx import TensorProto, helper
from onnxruntime.quantization.matmul_nbits_quantizer import DefaultWeightOnlyQuantConfig, DefaultWeightOnlyQuantizer
from safetensors import safe_open

from quantize_q4f16 import inspect

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "training"))
from train_qlora import CHECKPOINT_STEPS, MODEL, REVISION, UPSTREAM  # noqa: E402

BROWSER_MODEL = "qwen2.5-1.5b-instruct-external"
SOURCE_GRAPH = "onnx/model_stable_q4f16.onnx"
GRAPH = "onnx/model_q4f16.onnx"
SIDECAR = GRAPH + "_data"
CHUNK_DIR = SIDECAR + ".chunks"
CHUNK_BYTES = 16 * 1024**2
SIDECAR_BYTES = 1220770816
BASE_GRAPH_HASH = "9e41738ef5b2be4502a0b4ddf1ef814ab74dca376a83c3807929c97a2f045886"
BASE_SIDECAR_HASH = "52b9d9525eb28e5ceaed700fc779cdeb9541c7b168384e0765f4ad76ccbc9289"
MODEL_CONFIGS = ("config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json")
RUNTIME = ("transformers.web.js", "ort.jspi.mjs", "ort-wasm-simd-threaded.jspi.mjs",
           "ort-wasm-simd-threaded.jspi.wasm")
PROJECTIONS = {"self_attn": ("q_proj", "k_proj", "v_proj", "o_proj"),
               "mlp": ("gate_proj", "up_proj", "down_proj")}


def digest(path):
    with path.open("rb") as file:
        return file_digest(file, "sha256").hexdigest()


def load_selected(adapter):
    metadata = json.loads((adapter / "pointwise_metadata.json").read_text(encoding="utf-8"))
    if (metadata["model"], metadata["revision"], metadata["upstream"]) != (MODEL, REVISION, UPSTREAM):
        raise ValueError("The selected adapter must use the pinned standard Qwen checkpoint")
    selection = metadata["selection"]
    if (selection["step"] not in CHECKPOINT_STEPS or selection["split"] != "validation"
            or selection["metric"] != "assistant_only_eval_loss" or selection["records"] != 50):
        raise ValueError("Expected the adapter chosen on the full validation split")
    weights = adapter / "adapter_model.safetensors"
    if digest(weights) != selection["adapter_sha256"]:
        raise ValueError("Adapter SHA-256 differs from the selection record")
    config = json.loads((adapter / "adapter_config.json").read_text(encoding="utf-8"))
    if ((config["peft_type"], config["task_type"], config["r"], config["lora_alpha"], config["bias"],
         config.get("base_model_name_or_path"), config.get("revision"))
            != ("LORA", "CAUSAL_LM", 16, 32, "none", MODEL, REVISION)
            or set(config["target_modules"]) != {name for group in PROJECTIONS.values() for name in group}
            or any(config.get(option) for option in ("fan_in_fan_out", "use_dora", "use_rslora", "lora_bias",
                                                      "modules_to_save", "rank_pattern", "alpha_pattern"))):
        raise ValueError("Expected the verified Qwen LoRA module layout and scaling")
    return weights, {**metadata, "adapter_sha256": selection["adapter_sha256"]}


def inspect_template(path):
    if digest(path) != BASE_GRAPH_HASH:
        raise ValueError("Expected the exact stable graph preserved from the offline MV3 run")
    model = onnx.load_model(path, load_external_data=False)
    inspect(model)
    graph = model.graph
    tensors = {tensor.name: tensor for tensor in graph.initializer}
    consumers = Counter(name for node in graph.node for name in node.input)
    if sum(node.op_type == "ReduceMean" and any(name.endswith("/pw_mean") for name in node.output)
           for node in graph.node) != 57 or graph.output[0].type.tensor_type.shape.dim[1].dim_value != 1:
        raise ValueError("Expected 57 FP32 RMS norms and final-token logits")
    for shard in range(8):
        tensor = tensors[f"pw_embed_{shard}"]
        entries = {pair.key: pair.value for pair in tensor.external_data}
        length = 18992 * 1536 * 2
        if ((tensor.data_type, list(tensor.dims)) != (TensorProto.FLOAT16, [18992, 1536])
                or int(entries["offset"]) != shard * length or int(entries["length"]) != length
                or entries["location"] != Path(SIDECAR).name or consumers[tensor.name] != 2):
            raise ValueError("The tied FP16 embedding must remain shared across lookup and projection")
    intervals = []
    for tensor in graph.initializer:
        if tensor.data_location != TensorProto.EXTERNAL:
            continue
        entries = {pair.key: pair.value for pair in tensor.external_data}
        offset, length = int(entries["offset"]), int(entries["length"])
        if entries["location"] != Path(SIDECAR).name or not 0 <= offset < offset + length <= SIDECAR_BYTES:
            raise ValueError(f"Invalid external initializer range: {tensor.name}")
        intervals.append((offset, offset + length))
    ordered = sorted(intervals)
    if any(left[1] > right[0] for left, right in zip(ordered, ordered[1:])):
        raise ValueError("Overlapping external initializer ranges")

    plan = {}
    for node in graph.node:
        if node.domain != "com.microsoft" or node.op_type != "MatMulNBits":
            continue
        match = re.fullmatch(r"/model/layers\.(\d+)/(self_attn|mlp)/(\w+)/MatMul_Q4", node.name)
        if not match:
            raise ValueError(f"Unexpected quantized Qwen node: {node.name}")
        layer, group, projection = match.groups()
        attrs = {attr.name: helper.get_attribute_value(attr) for attr in node.attribute}
        k, n = attrs["K"], attrs["N"]
        if attrs["bits"] != 4 or attrs["block_size"] != 32 or k % 32 or len(node.input) != 3:
            raise ValueError(f"Unexpected symmetric q4f16 layout: {node.name}")
        module = f"model.layers.{layer}.{group}.{projection}"
        if module in plan:
            raise ValueError(f"Duplicate adapted module: {module}")
        slots = []
        for name, dtype, dims, expected_length in (
            (node.input[1], TensorProto.UINT8, [n, k // 32, 16], n * k // 2),
            (node.input[2], TensorProto.FLOAT16, [n * (k // 32)], n * k // 16),
        ):
            tensor = tensors[name]
            entries = {pair.key: pair.value for pair in tensor.external_data}
            if (tensor.data_type, list(tensor.dims), int(entries["length"]), consumers[name]) != (
                dtype, dims, expected_length, 1
            ):
                raise ValueError(f"Invalid initializer slot: {name}")
            slots.append((int(entries["offset"]), expected_length))
        plan[module] = (k, n, slots)
    expected = {f"model.layers.{layer}.{group}.{projection}"
                for layer in range(28) for group, projections in PROJECTIONS.items() for projection in projections}
    if set(plan) != expected:
        raise ValueError("Expected the complete map of 196 Qwen LoRA projections")
    return plan


def copy_base_sidecar(chunks, destination):
    full = sha256()
    with destination.open("xb") as output:
        for index, start in enumerate(range(0, SIDECAR_BYTES, CHUNK_BYTES)):
            buffer = (chunks / str(index)).read_bytes()
            if len(buffer) != min(CHUNK_BYTES, SIDECAR_BYTES - start):
                raise ValueError(f"Invalid preserved weight chunk {index}")
            output.write(buffer)
            full.update(buffer)
    if full.hexdigest() != BASE_SIDECAR_HASH:
        raise ValueError("Preserved weights differ from the verified MV3 sidecar")


def quantize_weight(weight, quantizer):
    # Train/PEFT matrices are [out, in]. ORT quantizes 32-value blocks down K in [in, out].
    with np.errstate(over="raise", invalid="raise"):
        matrix = np.ascontiguousarray(weight.T, dtype=np.float16)
    if not np.isfinite(matrix).all():
        raise ValueError("Non-finite or out-of-range merged projection")
    packed, scales, _ = quantizer.qbits_block_quant(matrix)
    return packed.tobytes(), scales.astype("<f2", copy=False).tobytes()


def patch_projections(sidecar, plan, base_weights, adapter_weights):
    quantizer = DefaultWeightOnlyQuantizer(DefaultWeightOnlyQuantConfig(bits=4, block_size=32, is_symmetric=True))
    expected_keys = {f"base_model.model.{module}.lora_{side}.weight" for module in plan for side in ("A", "B")}
    changed = 0
    with (sidecar.open("r+b") as file,
          safe_open(base_weights, framework="numpy") as base,
          safe_open(adapter_weights, framework="numpy") as adapter):
        if set(adapter.keys()) != expected_keys:
            raise ValueError("Expected exactly the trained Qwen A/B pairs")
        for module, (k, n, slots) in plan.items():
            weight = base.get_tensor(module + ".weight")
            a, b = [adapter.get_tensor(f"base_model.model.{module}.lora_{side}.weight").astype(np.float32)
                    for side in ("A", "B")]
            if weight.dtype != ml_dtypes.bfloat16 or (weight.shape, a.shape, b.shape) != ((n, k), (16, k), (n, 16)):
                raise ValueError(f"Unexpected weight or LoRA matrix orientation for {module}")
            weight = weight.astype(np.float32)
            before = quantize_weight(weight, quantizer)
            for block, (offset, length) in zip(before, slots, strict=True):
                file.seek(offset)
                if len(block) != length or file.read(length) != block:
                    raise ValueError(f"Zero-adapter requantization does not match the verified bytes: {module}")
            after = quantize_weight(weight + 2.0 * (b @ a), quantizer)
            for block, (offset, length) in zip(after, slots, strict=True):
                if len(block) != length:
                    raise ValueError(f"Requantization changed the byte extent of {module}")
                file.seek(offset)
                file.write(block)
            changed += int(before != after)
    if changed == 0:
        raise ValueError("The adapter produced no change to the q4f16 model")
    return changed


def split_sidecar(source, model):
    chunks = model / CHUNK_DIR
    chunks.mkdir()
    count = 0
    with source.open("rb") as file:
        while data := file.read(CHUNK_BYTES):
            (chunks / str(count)).write_bytes(data)
            count += 1
    return count


def export(args):
    template = args.baseline / "build" / "models" / BROWSER_MODEL
    graph = template / SOURCE_GRAPH
    plan = inspect_template(graph)
    if args.inspect:
        print(f"Verified {len(plan)} projection slots and the preserved optimized graph")
        return
    if not all((args.adapter, args.base, args.output)):
        raise ValueError("Pass --adapter, --base and --output for a selected adapter export")
    if args.output.exists():
        raise FileExistsError(args.output)
    adapter_weights, provenance = load_selected(args.adapter)
    base_weights = args.base / UPSTREAM["weights"]
    if digest(base_weights) != UPSTREAM["sha256"]:
        raise ValueError("The BF16 weights do not match the exact upstream revision")
    baseline = json.loads((args.baseline / "snapshot.json").read_text(encoding="utf-8"))
    runtime_hashes = {name: digest(args.baseline / "build" / "runtime-jspi" / name) for name in RUNTIME}
    if any(value != baseline["files"]["runtime-jspi/" + name] for name, value in runtime_hashes.items()):
        raise ValueError("Preserved runtime assets differ from the baseline")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.output.parent) as temporary:
        output = Path(temporary) / "export"
        build, native = output / "build", output / "native"
        model = build / "models" / BROWSER_MODEL
        (model / "onnx").mkdir(parents=True)
        (native / "onnx").mkdir(parents=True)
        for name, expected in baseline["files"].items():
            relative = Path(name)
            if relative.parts[0] == "models":
                continue
            if relative.is_absolute() or ".." in relative.parts:
                raise ValueError(f"Unsafe preserved build member: {name}")
            source = args.baseline / "build" / relative
            if digest(source) != expected:
                raise ValueError(f"Preserved build member differs from the baseline: {name}")
            target = build / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            copyfile(source, target)
        for name in MODEL_CONFIGS:
            if digest(template / name) != baseline["files"][f"models/{BROWSER_MODEL}/{name}"]:
                raise ValueError(f"Preserved model metadata differs from the baseline: {name}")
            copyfile(template / name, model / name)
        copyfile(graph, native / GRAPH)
        copyfile(graph, model / GRAPH)
        sidecar = native / SIDECAR
        copy_base_sidecar(template / CHUNK_DIR, sidecar)
        changed = patch_projections(sidecar, plan, base_weights, adapter_weights)
        onnx.checker.check_model(str(native / GRAPH))
        chunk_count = split_sidecar(sidecar, model)
        (model / "graph-sizes.json").write_text(json.dumps({Path(GRAPH).name: (model / GRAPH).stat().st_size,
            Path(SIDECAR).name: sidecar.stat().st_size}) + "\n", encoding="utf-8")
        assets = {file.relative_to(model).as_posix(): digest(file) for file in sorted(model.rglob("*")) if file.is_file()}
        build_bytes = sum(file.stat().st_size for file in build.rglob("*") if file.is_file())
        if build_bytes >= 2_000_000_000:
            raise ValueError("The isolated MV3 build exceeds the 2 GB package budget")
        (output / "pointwise_export.json").write_text(json.dumps({
            "format": "qwen-js-pi-external-chunks-v1", "training": provenance, "model_sha256": assets[GRAPH],
            "base_graph_sha256": BASE_GRAPH_HASH, "base_external_data_sha256": BASE_SIDECAR_HASH,
            "external_data_sha256": digest(sidecar), "external_data_bytes": sidecar.stat().st_size,
            "chunk_bytes": CHUNK_BYTES, "chunks": chunk_count, "asset_sha256": assets,
            "runtime_sha256": runtime_hashes, "ort_web": "1.29.0", "transformers_js": "4.2.0",
            "patched_projections": len(plan), "changed_projections": changed, "mv3_build_bytes": build_bytes,
            "packages": {name: version(name) for name in ("onnx", "onnxruntime", "safetensors", "numpy", "ml-dtypes")}
        }, indent=2) + "\n", encoding="utf-8")
        output.rename(args.output)
    print(f"Selected step {provenance['selection']['step']} exported to {args.output} ({changed}/{len(plan)} changed projections)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path, help="Preserved pretrained MV3 snapshot root")
    parser.add_argument("--inspect", action="store_true")
    parser.add_argument("--adapter", type=Path, help="Colab train/selected-adapter directory")
    parser.add_argument("--base", type=Path, help="Pinned upstream BF16 snapshot directory")
    parser.add_argument("--output", type=Path, help="Fresh directory for native ONNX, MV3 model assets and provenance")
    export(parser.parse_args())


if __name__ == "__main__":
    main()
