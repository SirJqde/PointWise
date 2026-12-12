"""Check or apply a PointWise PEFT adapter to the pinned q4f16 decoder in an isolated copy."""
import argparse
from collections import Counter
from contextlib import ExitStack
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import struct

REVISION = "6f21c99d7e18237f8d2ce92aadfdbfeba877f63a"
DECODER = "onnx/decoder_model_merged_q4f16.onnx"
DECODER_SHA256 = "73c0f1fe04f9a3a048fb3319c0671b6cf0346bf33a3a8624c853bcffe01c24a4"
PROJECTIONS = re.compile(
    r"^(?:.*\.)?(layers\.\d+\.(?:(?:self_attn|mlp)\.\w+|per_layer_input_gate|per_layer_projection))$"
)


def destination(module):
    if module == "per_layer_projection":
        return "/model/per_layer_projection/MatMul_Quant"
    match = re.fullmatch(r"(layers\.\d+)\.(.+)", module)
    layer, rest = match.groups()
    if rest.startswith("self_attn."):
        path = "attn/" + rest.split(".")[1]
    elif rest in {"mlp.gate_proj", "mlp.up_proj"}:
        path = "mlp/gate_up_proj"
    elif rest == "mlp.down_proj":
        path = "mlp/down_proj"
    elif rest in {"per_layer_input_gate", "per_layer_projection"}:
        path = "per_layer/" + rest
    else:
        raise ValueError(f"Unsupported adapted module {module}")
    return f"/model/{layer}/{path}/MatMul_Quant"


def canonical(name):
    match = PROJECTIONS.fullmatch(name)
    if match:
        return match.group(1)
    if re.fullmatch(r"(?:.*\.)?(?:language_model\.)?per_layer_projection", name):
        return "per_layer_projection"
    raise ValueError(f"Unsupported weight name {name}")


def adapter_pairs(keys):
    pairs = {}
    for key in keys:
        match = re.fullmatch(r"(.+)\.lora_([AB])\.weight", key)
        if not match:
            raise ValueError(f"Unexpected PEFT tensor {key}")
        module, side = match.groups()
        module = canonical(module)
        pair = pairs.setdefault(module, {})
        if side in pair:
            raise ValueError(f"Duplicate LoRA tensor for {module}")
        pair[side] = key
    if not pairs or any(set(pair) != {"A", "B"} for pair in pairs.values()):
        raise ValueError("Expected paired PEFT A and B matrices")
    return pairs


def sources_for(node, adapted):
    if node.endswith("/mlp/gate_up_proj/MatMul_Quant"):
        layer = adapted[0].split(".mlp.")[0]
        return [layer + ".mlp.gate_proj", layer + ".mlp.up_proj"]
    if len(adapted) != 1:
        raise ValueError(f"Multiple adapters for {node}")
    return adapted


def verify_config(config):
    if (config.get("peft_type") != "LORA" or config.get("bias", "none") != "none" or
            any(config.get(option) for option in ("fan_in_fan_out", "use_dora", "use_rslora",
                                                  "modules_to_save", "rank_pattern", "alpha_pattern", "lora_bias"))):
        raise ValueError("Expected standard PEFT linear LoRA without extra tensors or custom scaling")
    if (config.get("r"), config.get("lora_alpha")) != (16, 32):
        raise ValueError("Expected PointWise rank 16, alpha 32")
    return config["lora_alpha"] / config["r"]


def inspect_graph(path):
    import onnx
    from onnx import TensorProto, helper

    graph = onnx.load_model(path, load_external_data=False).graph
    tensors = {tensor.name: tensor for tensor in graph.initializer}
    consumers = Counter(name for node in graph.node for name in node.input)
    layouts = {}
    for node in graph.node:
        if node.domain != "com.microsoft" or node.op_type != "MatMulNBits":
            continue
        attrs = {attr.name: helper.get_attribute_value(attr) for attr in node.attribute}
        if attrs.get("bits") != 4 or attrs.get("block_size") != 32 or len(node.input) != 4:
            continue
        inputs = [tensors.get(name) for name in node.input[1:]]
        if any(tensor is None for tensor in inputs):
            continue
        if [tensor.data_type for tensor in inputs] != [TensorProto.UINT8, TensorProto.FLOAT16, TensorProto.UINT8]:
            continue
        if any(consumers[tensor.name] != 1 for tensor in inputs):
            continue
        offsets = []
        for tensor in inputs:
            entries = {pair.key: pair.value for pair in tensor.external_data}
            if entries.get("location") != path.name + "_data" or not {"offset", "length"} <= entries.keys():
                break
            offsets.append((int(entries["offset"]), int(entries["length"]), list(tensor.dims)))
        if len(offsets) == 3:
            layouts[node.name] = {"k": attrs["K"], "n": attrs["N"], "slots": offsets}
    return layouts


def quantize(matrix):
    """Reproduce the pinned export's asymmetric int4 rounding and nibble layout."""
    import numpy as np
    k, n = matrix.shape
    block_size = 32
    blocks = (k + block_size - 1) // block_size
    packed = np.empty((n, blocks, block_size // 2), dtype=np.uint8)
    scales = np.empty((n, blocks), dtype=np.float16)
    zero_points = np.zeros((n, (blocks + 1) // 2), dtype=np.uint8)
    for start in range(0, n, 256):
        rows = np.ascontiguousarray(matrix[:, start:start + 256].T, dtype=np.float32)
        if k % block_size:
            rows = np.pad(rows, ((0, 0), (0, blocks * block_size - k)))
        values = rows.reshape(len(rows), blocks, block_size)
        lower = np.minimum(values.min(axis=-1), 0)
        upper = np.maximum(values.max(axis=-1), 0)
        scale = (upper - lower) / 15
        safe_scale = np.where(scale == 0, 1, scale)
        zero = np.clip(np.rint(-lower / safe_scale), 0, 15).astype(np.uint8)
        quantized = np.clip(np.rint(values / safe_scale[..., None] + zero[..., None]), 0, 15).astype(np.uint8)
        end = start + len(rows)
        packed[start:end] = quantized[..., ::2] | (quantized[..., 1::2] << 4)
        scales[start:end] = scale.astype(np.float16)
        zero_points[start:end, :zero[:, ::2].shape[1]] = zero[:, ::2]
        zero_points[start:end, :zero[:, 1::2].shape[1]] |= zero[:, 1::2] << 4
    return packed, scales, zero_points


def load_base_index(base):
    index = base / "model.safetensors.index.json"
    if index.is_file():
        weights = json.loads(index.read_text(encoding="utf-8"))["weight_map"]
    else:
        weights = dict.fromkeys(TensorFile(base / "model.safetensors").keys(), "model.safetensors")
    # Gemma 4 also names audio and vision blocks "layers". Resolve against the
    # text tower whenever the checkpoint has an explicit language model.
    if any(key.startswith("model.language_model.") for key in weights):
        weights = {key: file for key, file in weights.items() if key.startswith("model.language_model.")}
    result = {}
    for key, file in weights.items():
        if key.endswith(".weight"):
            try:
                module = canonical(key.removesuffix(".weight"))
            except ValueError:
                continue
            if module in result:
                raise ValueError(f"Ambiguous base tensor {module}")
            if Path(file).name != file:
                raise ValueError("Unsafe safetensors shard path")
            result[module] = (file, key)
    return result


class TensorFile:
    """Read individual floating-point tensors from a safetensors file."""

    def __init__(self, path):
        self.path = path
        self.size = path.stat().st_size
        with path.open("rb") as file:
            header_size, = struct.unpack("<Q", file.read(8))
            if not 0 < header_size <= 64 * 1024**2 or header_size > self.size - 8:
                raise ValueError(f"Invalid safetensors header size: {path}")
            self.header = json.loads(file.read(header_size))
        self.payload = 8 + header_size

    def keys(self):
        return (name for name in self.header if name != "__metadata__")

    def as_float32(self, name):
        import numpy as np
        from ml_dtypes import bfloat16

        entry = self.header[name]
        dtype = np.dtype({"F32": "<f4", "F16": "<f2", "BF16": bfloat16}[entry["dtype"]])
        shape = entry["shape"]
        start, end = entry["data_offsets"]
        if (not shape or min(shape) < 1 or not 0 <= start < end <= self.size - self.payload or
                end - start != np.prod(shape, dtype=np.int64) * dtype.itemsize):
            raise ValueError(f"Invalid safetensors payload for {name}")
        array = np.memmap(self.path, dtype=dtype, mode="r", offset=self.payload + start, shape=tuple(shape))
        return np.array(array, dtype=np.float32, copy=True)


def patch(args, plan, pairs, scale):
    import numpy as np

    metadata = json.loads((args.adapter / "pointwise_metadata.json").read_text(encoding="utf-8"))
    if not args.base_revision or metadata.get("base_revision") != args.base_revision:
        raise ValueError("Base revision must match the exact revision recorded by PointWise")
    if not re.fullmatch(r"[0-9a-f]{40}", args.base_revision):
        raise ValueError("Base revision must be the full commit SHA")
    source_revision = getattr(args, "source_revision", None) or args.base_revision
    if not re.fullmatch(r"[0-9a-f]{40}", source_revision):
        raise ValueError("Source revision must be the full commit SHA")
    if args.base.name != source_revision or args.base.parent.name != "snapshots":
        raise ValueError("Use the Hugging Face snapshots/<source revision> directory for original weights")
    config_file = args.base / "config.json"
    if config_file.exists() and json.loads(config_file.read_text(encoding="utf-8")).get("quantization_config"):
        raise ValueError("Requantization requires a full-precision source snapshot")
    weight_index = load_base_index(args.base)
    for item in plan:
        if missing := set(item["sources"]) - weight_index.keys():
            raise ValueError(f"Missing full-precision base tensors: {sorted(missing)}")
    output = args.output
    if output and (output.exists() or args.onnx.resolve() in output.resolve().parents):
        raise ValueError("Output must be a new path outside the base ONNX directory")
    for path in args.onnx.rglob("*.part"):
        raise ValueError(f"Unfinished ONNX download: {path}")
    graph = args.onnx / DECODER
    temporary = output.with_name(output.name + ".incomplete") if output else None
    if temporary:
        if temporary.exists():
            raise ValueError(f"{temporary} already exists")
        shutil.copytree(args.onnx, temporary)
    mapped = []
    with ExitStack() as stack:
        adapter = TensorFile(args.adapter / "adapter_model.safetensors")
        originals = {}
        original_data = stack.enter_context(Path(str(graph) + "_data").open("rb"))
        target_data = stack.enter_context(Path(str(temporary / DECODER) + "_data").open("r+b")) if temporary else None
        for item in plan:
            pieces, baseline = [], []
            for module in item["sources"]:
                file, key = weight_index[module]
                if file not in originals:
                    originals[file] = TensorFile(args.base / file)
                weight = originals[file].as_float32(key)
                if not np.isfinite(weight).all():
                    raise ValueError(f"Non-finite base weights: {module}")
                baseline.append(weight)
                if module in pairs:
                    a, b = (adapter.as_float32(pairs[module][side]) for side in ("A", "B"))
                    if a.shape != (16, weight.shape[1]) or b.shape != (weight.shape[0], 16):
                        raise ValueError(f"PEFT orientation mismatch for {module}")
                    weight = weight + scale * (b @ a)
                pieces.append(weight)
            for matrices, update in ((baseline, False), (pieces, True)):
                matrix = np.concatenate(matrices, axis=0).T
                if matrix.shape != (item["k"], item["n"]) or not np.isfinite(matrix.astype(np.float16)).all():
                    raise ValueError(f"Invalid merged matrix for {item['node']}")
                arrays = quantize(matrix)
                if len(arrays) != len(item["slots"]):
                    raise ValueError(f"Wrong quantized initializer count for {item['node']}")
                for array, (offset, length, dimensions) in zip(arrays, item["slots"], strict=True):
                    raw = array.tobytes()
                    if len(raw) != length or list(array.shape) != dimensions:
                        raise ValueError(f"Incompatible quantized slot for {item['node']}")
                    if update:
                        if target_data:
                            target_data.seek(offset)
                            target_data.write(raw)
                    else:
                        original_data.seek(offset)
                        if original_data.read(length) != raw:
                            raise ValueError(f"Base requantization is not byte-equivalent for {item['node']}")
            mapped.append(item["node"])
    provenance = {
        "base_revision": args.base_revision, "source_revision": source_revision, "onnx_revision": REVISION,
        "adapter_sha256": sha256((args.adapter / "adapter_model.safetensors").read_bytes()).hexdigest(),
        "decoder_graph_sha256": sha256(graph.read_bytes()).hexdigest(), "scale": scale,
    }
    if temporary:
        provenance["matrices_patched"] = mapped
        (temporary / "pointwise_export.json").write_text(
            json.dumps(provenance, indent=2) + "\n", encoding="utf-8"
        )
        temporary.rename(output)
    else:
        print(json.dumps({**provenance, "base_bytes_verified": True, "compatible_matrices": mapped}, indent=2))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("onnx", type=Path, help="Pinned community model directory")
    parser.add_argument("--adapter", type=Path)
    parser.add_argument("--base", type=Path, help="Existing full-precision Hugging Face snapshot")
    parser.add_argument("--base-revision")
    parser.add_argument("--source-revision", help="Full-precision source revision when distinct from the training checkpoint")
    parser.add_argument("--output", type=Path, help="New path. Omit to check without writing an artifact.")
    args = parser.parse_args()
    if args.base and not args.adapter:
        parser.error("--base requires --adapter")
    if (args.base_revision or args.source_revision) and not args.base:
        parser.error("Revision arguments require --base")
    if args.output and not args.base:
        parser.error("--output requires --base")
    graph = args.onnx / DECODER
    if sha256(graph.read_bytes()).hexdigest() != DECODER_SHA256:
        raise ValueError("Decoder graph does not match the pinned ONNX revision")
    layouts = inspect_graph(graph)
    if not layouts:
        raise ValueError("No compatible asymmetric q4f16 decoder matrices")
    if not args.adapter:
        if args.output:
            parser.error("--output requires --adapter")
        print(json.dumps({"compatible_nodes": len(layouts), "node_names": sorted(layouts)}, indent=2))
        return
    scale = verify_config(json.loads((args.adapter / "adapter_config.json").read_text(encoding="utf-8")))
    pairs = adapter_pairs(TensorFile(args.adapter / "adapter_model.safetensors").keys())
    by_node = {}
    for module in pairs:
        node = destination(module)
        if node not in layouts:
            raise ValueError(f"No matching verified ONNX node for {module}: {node}")
        by_node.setdefault(node, []).append(module)
    plan = [{"node": node, "sources": sources_for(node, modules), **layouts[node]}
            for node, modules in sorted(by_node.items())]
    size = Path(str(graph) + "_data").stat().st_size
    slots = sorted((start, start + length) for item in plan for start, length, _ in item["slots"])
    if any(start < 0 or end <= start or end > size for start, end in slots) or any(
            left[1] > right[0] for left, right in zip(slots, slots[1:])):
        raise ValueError("Quantized slots overlap or are outside the external data file")
    if args.base:
        patch(args, plan, pairs, scale)
    else:
        print(json.dumps({"scale": scale, "adapted_modules": len(pairs), "planned_matrices": plan}, indent=2))


if __name__ == "__main__":
    main()
