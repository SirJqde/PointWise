"""Repack the pinned Qwen q4f16 graph without changing any tensor bytes."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from shutil import copyfile

import onnx

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
if args.output.exists():
    raise FileExistsError(args.output)
name = "model_q4f16.onnx"
source = args.source / "onnx" / name
args.output.mkdir(parents=True)
for filename in ["config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json"]:
    copyfile(args.source / filename, args.output / filename)
dest = args.output / "onnx" / name
dest.parent.mkdir()
model = onnx.load(source, load_external_data=False)
expected = {tensor.name: sha256(tensor.raw_data).digest() for tensor in model.graph.initializer if tensor.HasField("raw_data")}
onnx.save_model(model, dest, save_as_external_data=True, all_tensors_to_one_file=True,
                location=name + "_data", size_threshold=1024)
# Hash the new byte ranges directly to validate each tensor without a second full model in memory.
repacked = onnx.load(dest, load_external_data=False)
assert len(repacked.graph.initializer) == len(model.graph.initializer)
assert repacked.graph.node == model.graph.node
assert repacked.graph.input == model.graph.input and repacked.graph.output == model.graph.output
with dest.with_name(name + "_data").open("rb") as data:
    for tensor in repacked.graph.initializer:
        if tensor.name not in expected:
            continue
        if tensor.data_location == onnx.TensorProto.EXTERNAL:
            details = {entry.key: entry.value for entry in tensor.external_data}
            data.seek(int(details["offset"]))
            digest, remaining = sha256(), int(details["length"])
            while remaining:
                block = data.read(min(remaining, 8 * 1024 ** 2))
                if not block:
                    raise EOFError(tensor.name)
                digest.update(block)
                remaining -= len(block)
            actual = digest.digest()
        else:
            actual = sha256(tensor.raw_data).digest()
        if actual != expected[tensor.name]:
            raise ValueError(f"Repacked initializer bytes differ: {tensor.name}")
onnx.checker.check_model(str(dest))
sizes = {path.name: path.stat().st_size for path in dest.parent.iterdir()}
(args.output / "graph-sizes.json").write_text(json.dumps(sizes) + "\n", encoding="utf-8")
print(json.dumps(sizes))
