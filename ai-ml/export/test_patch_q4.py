import unittest
from pathlib import Path
from contextlib import redirect_stdout
from io import StringIO
import json
import struct
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import numpy as np
from patch_q4 import DECODER, adapter_pairs, destination, inspect_graph, patch, quantize, sources_for, verify_config


def write_tensors(path, tensors):
    header = {}
    payload = bytearray()
    for name, array in tensors.items():
        array = np.asarray(array, dtype=np.float32)
        start = len(payload)
        payload.extend(array.tobytes())
        header[name] = {"dtype": "F32", "shape": list(array.shape), "data_offsets": [start, len(payload)]}
    raw = json.dumps(header).encode()
    path.write_bytes(struct.pack("<Q", len(raw)) + raw + payload)


class ExportTests(unittest.TestCase):
    def test_base_dry_run_checks_parity_without_writing_a_model(self):
        revision = "a" * 40
        source_revision = "b" * 40
        module = "layers.0.self_attn.q_proj"
        weight = np.arange(64, dtype=np.float32).reshape(2, 32)
        arrays = quantize(weight.T)
        packed = b"".join(array.tobytes() for array in arrays)
        offsets = np.cumsum([0] + [array.nbytes for array in arrays[:-1]])
        plan = [{"node": destination(module), "k": 32, "n": 2,
                 "sources": [module], "slots": [
                     (int(offset), array.nbytes, list(array.shape))
                     for offset, array in zip(offsets, arrays, strict=True)
                 ]}]
        with TemporaryDirectory() as directory:
            root = Path(directory)
            args = SimpleNamespace(adapter=root / "adapter", onnx=root / "base-onnx",
                                   base=root / "snapshots" / source_revision, base_revision=revision,
                                   source_revision=source_revision, output=None)
            graph = args.onnx / DECODER
            graph.parent.mkdir(parents=True)
            graph.write_bytes(b"graph")
            data = graph.with_name(graph.name + "_data")
            data.write_bytes(packed)
            args.adapter.mkdir()
            (args.adapter / "pointwise_metadata.json").write_text(json.dumps({"base_revision": revision}))
            write_tensors(args.adapter / "adapter_model.safetensors", {"A": np.zeros((16, 32)), "B": np.zeros((2, 16))})
            args.base.mkdir(parents=True)
            (args.base / "model.safetensors.index.json").write_text(
                json.dumps({"weight_map": {module + ".weight": "base.safetensors"}})
            )
            write_tensors(args.base / "base.safetensors", {module + ".weight": weight})
            with redirect_stdout(StringIO()) as result:
                patch(args, plan, {module: {"A": "A", "B": "B"}}, 2)
            report = json.loads(result.getvalue())
            self.assertTrue(report["base_bytes_verified"])
            self.assertEqual(report["source_revision"], source_revision)
            self.assertEqual(data.read_bytes(), packed)
            self.assertEqual(set(root.iterdir()), {args.adapter, args.onnx, args.base.parent})
            data.write_bytes(b"\xff" + packed[1:])
            with self.assertRaisesRegex(ValueError, "not byte-equivalent"):
                patch(args, plan, {module: {"A": "A", "B": "B"}}, 2)

    def test_peft_pairing_and_fused_mapping(self):
        prefix = "base_model.model.model.language_model.layers.3.mlp.gate_proj"
        pairs = adapter_pairs([prefix + ".lora_A.weight", prefix + ".lora_B.weight"])
        module = next(iter(pairs))
        node = destination(module)
        self.assertEqual(node, "/model/layers.3/mlp/gate_up_proj/MatMul_Quant")
        self.assertEqual(sources_for(node, [module]), ["layers.3.mlp.gate_proj", "layers.3.mlp.up_proj"])
        with self.assertRaises(ValueError):
            adapter_pairs([prefix + ".lora_A.weight"])

    def test_scale_and_quantized_layout(self):
        cfg = {"peft_type": "LORA", "r": 16, "lora_alpha": 32}
        self.assertEqual(verify_config(cfg), 2)
        with self.assertRaises(ValueError):
            verify_config({**cfg, "use_rslora": True})
        matrix = np.random.default_rng(42).normal(size=(64, 5)).astype(np.float16)
        tensors = quantize(matrix)
        self.assertEqual([x.shape for x in tensors], [(5, 2, 16), (5, 2), (5, 1)])
        self.assertEqual([x.dtype for x in tensors], [np.uint8, np.float16, np.uint8])

    def test_pinned_decoder_uses_fused_gate_and_shared_kv_layout(self):
        graph = Path(__file__).parent / "browser/models/gemma-4-E2B-it-ONNX" / DECODER
        if not graph.exists():
            self.skipTest("Provision the base graph first")
        layouts = inspect_graph(graph)
        self.assertEqual(len(layouts), 242)
        self.assertEqual(sum("/k_proj/" in name for name in layouts), 15)
        self.assertEqual(sum("/v_proj/" in name for name in layouts), 15)
        self.assertEqual(sum("/gate_up_proj/" in name for name in layouts), 35)
        first = layouts["/model/layers.0/mlp/gate_up_proj/MatMul_Quant"]
        self.assertEqual((first["k"], first["n"]), (1536, 12288))


if __name__ == "__main__":
    unittest.main()
