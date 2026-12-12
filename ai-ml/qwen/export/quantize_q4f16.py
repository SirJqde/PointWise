"""Build and check the single-session Qwen2 q4f16 graph for Transformers.js."""
import argparse
from hashlib import file_digest
from importlib.metadata import version
import json
from pathlib import Path
import re
from shutil import copyfile

import onnx
from onnx import TensorProto, helper

LAYERS = 28
PROJECTIONS = {"q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"}
MODEL_ASSETS = ("config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json",
                "onnx/model_q4f16.onnx")


def inspect(model):
    inputs = {value.name: value.type.tensor_type.elem_type for value in model.graph.input}
    outputs = {value.name: value.type.tensor_type.elem_type for value in model.graph.output}
    expected_inputs = dict.fromkeys(("input_ids", "position_ids", "attention_mask"), TensorProto.INT64)
    expected_outputs = {"logits": TensorProto.FLOAT}
    for layer in range(LAYERS):
        for part in ("key", "value"):
            expected_inputs[f"past_key_values.{layer}.{part}"] = TensorProto.FLOAT
            expected_outputs[f"present.{layer}.{part}"] = TensorProto.FLOAT
    if inputs != expected_inputs or outputs != expected_outputs:
        raise ValueError("Unexpected Qwen2 logits or dynamic past/present cache interface")
    for item in list(model.graph.input)[3:] + list(model.graph.output)[1:]:
        dims = item.type.tensor_type.shape.dim
        if len(dims) != 4 or dims[1].dim_value != 2 or dims[3].dim_value != 128 or not dims[2].dim_param:
            raise ValueError(f"Expected Qwen2 GQA cache [batch, 2, dynamic_sequence, 128]: {item.name}")


def check_quantized(model):
    inspect(model)
    qnodes = [node for node in model.graph.node if node.op_type == "MatMulNBits" and node.domain == "com.microsoft"]
    tensors = {value.name: value for value in model.graph.initializer}
    if len(qnodes) != LAYERS * len(PROJECTIONS):
        raise ValueError(f"Expected {LAYERS * len(PROJECTIONS)} quantized Qwen projections")
    for node in qnodes:
        attrs = {attr.name: helper.get_attribute_value(attr) for attr in node.attribute}
        if attrs.get("bits") != 4 or attrs.get("block_size") != 32 or len(node.input) != 3:
            raise ValueError(f"Expected symmetric 4-bit blocks of 32: {node.name}")
        if tensors[node.input[2]].data_type != TensorProto.FLOAT16:
            raise ValueError(f"Expected FP16 quantization scales: {node.name}")
    if any(value.data_location == TensorProto.EXTERNAL for value in model.graph.initializer):
        raise ValueError("Expected one self-contained graph")
    return {"cache_inputs": 2 * LAYERS, "cache_outputs": 2 * LAYERS,
            "projection_nodes": len(qnodes), "cache_dtype": "float32", "cache_shape": ["batch", 2, "sequence", 128]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("graph", type=Path, help="Optimum Qwen2 graph or a q4f16 graph with --inspect")
    parser.add_argument("--merged", type=Path, help="Merged checkpoint with tokenizer and provenance")
    parser.add_argument("--output", type=Path, help="New local Transformers.js model directory")
    parser.add_argument("--inspect", action="store_true")
    args = parser.parse_args()
    if args.inspect:
        print(json.dumps(check_quantized(onnx.load(args.graph, load_external_data=False)), indent=2))
        return
    if not args.merged or not args.output or args.output.exists():
        parser.error("Pass --merged and a new --output directory")

    from onnxconverter_common.float16 import convert_float_to_float16
    from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer

    graph = onnx.load(args.graph)
    inspect(graph)
    weights = {value.name for value in graph.graph.initializer}
    matches = {}
    for node in graph.graph.node:
        match = re.search(r"/layers\.(\d+)/[^/]+/([^/]+)/MatMul$", node.name)
        if node.op_type == "MatMul" and len(node.input) == 2 and node.input[1] in weights and match:
            layer, projection = match.groups()
            if projection in PROJECTIONS:
                matches[int(layer), projection] = node.name
    if set(matches) != {(layer, name) for layer in range(LAYERS) for name in PROJECTIONS}:
        raise ValueError("Missing Qwen projection initializers in the exported ONNX graph")
    half = convert_float_to_float16(graph, keep_io_types=True, disable_shape_infer=True)
    names = set(matches.values())
    excluded = [node.name for node in half.graph.node if node.op_type == "MatMul" and node.name not in names]
    quantizer = MatMulNBitsQuantizer(half, bits=4, block_size=32, is_symmetric=True, nodes_to_exclude=excluded)
    quantizer.process()
    quantized = quantizer.model.model
    details = check_quantized(quantized)
    args.output.mkdir(parents=True)
    for name in MODEL_ASSETS[:-1]:
        copyfile(args.merged / name, args.output / name)
    dest = args.output / MODEL_ASSETS[-1]
    dest.parent.mkdir()
    onnx.save_model(quantized, dest, save_as_external_data=False)
    onnx.checker.check_model(str(dest))
    if sum(path.stat().st_size for path in args.output.rglob("*") if path.is_file()) >= 1_970_000_000:
        raise ValueError("Model leaves insufficient package headroom for PointWise and its browser runtime")
    asset_hashes = {}
    for name in MODEL_ASSETS:
        with (args.output / name).open("rb") as file:
            asset_hashes[name] = file_digest(file, "sha256").hexdigest()
    details["asset_sha256"] = asset_hashes
    details["model_sha256"] = asset_hashes[MODEL_ASSETS[-1]]
    provenance = json.loads((args.merged / "pointwise_metadata.json").read_text(encoding="utf-8"))
    details.update({"training": provenance, "packages": {name: version(name) for name in
                    ["onnx", "onnxruntime", "onnxconverter-common", "optimum-onnx", "transformers", "peft", "torch"]}})
    (args.output / "pointwise_export.json").write_text(json.dumps(details, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
