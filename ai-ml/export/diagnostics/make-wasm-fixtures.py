"""Generate small synthetic ORT compatibility fixtures. No Gemma model data is read."""
import sys
from pathlib import Path
import numpy as np
from onnx import TensorProto as T, helper as h, numpy_helper as n, save
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from patch_q4 import quantize

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def write(name, node, inputs, outputs, weights):
    graph = h.make_graph([node], name, inputs, outputs,
                         [n.from_array(array, key) for key, array in weights.items()])
    save(h.make_model(graph, ir_version=10, opset_imports=[
        h.make_opsetid("", 21), h.make_opsetid("com.microsoft", 1)
    ]), out / (name + ".onnx"))


vi = h.make_tensor_value_info
for precision, dtype in [("fp16", np.float16), ("fp32", np.float32)]:
    kind = T.FLOAT16 if precision == "fp16" else T.FLOAT
    k, cols = 1536, 2048
    b, scales, zero = quantize(np.ones((k, cols), dtype=np.float16))
    write("matmul-" + precision,
          h.make_node("MatMulNBits", ["x", "b", "s", "z"], ["y"], domain="com.microsoft",
                      K=k, N=cols, bits=4, block_size=32),
          [vi("x", kind, [1, k])], [vi("y", kind, [1, cols])],
          {"b": b, "s": scales.astype(dtype), "z": zero})
    write("gather-" + precision,
          h.make_node("GatherBlockQuantized", ["b", "x", "s", "z"], ["y"], domain="com.microsoft",
                      bits=4, block_size=32, gather_axis=0, quantize_axis=1),
          [vi("x", T.INT64, [1])], [vi("y", kind, [1, 32])],
          {"b": np.full((4, 16), 0x11, dtype=np.uint8), "s": np.ones((4, 1), dtype=dtype),
           "z": np.zeros((4, 1), dtype=np.uint8)})
    write("gqa-" + precision,
          h.make_node("GroupQueryAttention", ["x", "k", "v", "pk", "pv", "seq", "total", "", "", "pos", "bias"],
                      ["y", "present_key", "present_value"], domain="com.microsoft",
                      num_heads=8, kv_num_heads=1, scale=1.0, local_window_size=512,
                      softcap=0.0, do_rotary=0, rotary_interleaved=0),
          [vi("x", kind, [1, 1, 256])], [vi("y", kind, [1, 1, 256]),
               vi("present_key", kind, [1, 1, 1, 32]), vi("present_value", kind, [1, 1, 1, 32])],
          {"k": np.zeros((1, 1, 32), dtype=dtype), "v": np.ones((1, 1, 32), dtype=dtype),
           "pk": np.zeros((1, 1, 0, 32), dtype=dtype), "pv": np.zeros((1, 1, 0, 32), dtype=dtype),
           "seq": np.array([0], dtype=np.int32), "total": np.array(1, dtype=np.int32),
           "pos": np.array([[0]], dtype=np.int64), "bias": np.zeros((1, 8, 1, 1), dtype=dtype)})
