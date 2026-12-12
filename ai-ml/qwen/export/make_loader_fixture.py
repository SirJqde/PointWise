"""Stage an offline WebGPU fixture with one exact 24 KiB external initializer."""
import argparse
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
weights = ((np.arange(12288, dtype=np.float32) % 127 - 63) / 16).astype("<f2").reshape(192, 64)
(args.output / "fixture.weights").write_bytes(weights.tobytes())
initializer = helper.make_tensor("weight", TensorProto.FLOAT16, [192, 64], weights.tobytes(), raw=True)
onnx.external_data_helper.set_external_data(initializer, "fixture.weights", offset=0, length=weights.nbytes)
initializer.ClearField("raw_data")
node = helper.make_node("MatMul", ["input", "weight"], ["output"])
inputs = [helper.make_tensor_value_info("input", TensorProto.FLOAT16, [1, 192])]
outputs = [helper.make_tensor_value_info("output", TensorProto.FLOAT16, [1, 64])]
graph = helper.make_graph([node], "external-fp16", inputs, outputs, [initializer])
model = helper.make_model(graph, ir_version=9, opset_imports=[helper.make_opsetid("", 17)])
onnx.save_model(model, args.output / "fixture.onnx")
