"""Trace original or optimized native Qwen ONNX decoding under a RAM watchdog."""
import argparse
import ctypes
import json
import os
from pathlib import Path
import threading


class MemoryStatus(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
        (name, ctypes.c_ulonglong)
        for name in ("total", "available", "commit_total", "commit_available", "virtual", "virtual_available", "extended")
    ]


def available():
    status = MemoryStatus()
    status.length = ctypes.sizeof(status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        raise ctypes.WinError()
    return status.available


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("model", type=Path, help="Native external-data ONNX graph")
    parser.add_argument("tokens", type=Path, nargs="?", help="JSON with promptIds and two forced continuation IDs")
    parser.add_argument("--browser-log", type=Path, help="Replay the cold prompt from an installed MV3 probe")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--decode", type=int, help="Override the number of decode steps")
    args = parser.parse_args()
    if bool(args.tokens) == bool(args.browser_log):
        parser.error("Pass either a fixed token fixture or --browser-log")
    if args.browser_log:
        rows = [json.loads(line) for line in args.browser_log.read_text(encoding="utf-8").splitlines()]
        prompt = next(row for row in rows if row.get("stage") == "prefill" and row.get("id") == "cold")
        browser_ids = next(row["generatedIds"] for row in rows
                           if row.get("stage") == "generation" and row.get("id") == "cold")
        steps = args.decode if args.decode is not None else len(browser_ids)
    else:
        prompt = json.loads(args.tokens.read_text(encoding="utf-8"))
        browser_ids = None
        steps = args.decode if args.decode is not None else 3
    if steps < (1 if args.browser_log else 3):
        parser.error("The replay requires a positive decode length, or at least three fixed-token steps")
    base = available()
    if base < 4 * 2**30:
        raise RuntimeError("Insufficient available RAM for the original-model reference")
    stop = threading.Event()
    peak = 0

    def watch():
        nonlocal peak
        while not stop.wait(0.05):
            peak = max(peak, base - available())
            if peak > 3_000_000_000:
                print(json.dumps({"physicalBytes": peak, "error": "Original CPU reference crossed 3 GB"}), flush=True)
                os._exit(73)

    watchdog = threading.Thread(target=watch, daemon=True)
    watchdog.start()
    try:
        import numpy as np
        import onnx
        import onnxruntime as ort
        from onnx import TensorProto, helper

        graph = onnx.load(args.model, load_external_data=False)
        embedding = "/model/embed_tokens/Gather_output_0"
        hidden = next((node.output[0] for node in graph.graph.node if node.name == "/model/norm/Mul_1"), "pw_final_hidden")
        for name in (embedding, hidden):
            graph.graph.output.append(helper.make_tensor_value_info(name, TensorProto.FLOAT16, [1, None, 1536]))
        tapped = args.model.with_name("reference_tapped.onnx")
        onnx.save_model(graph, tapped)
        options = ort.SessionOptions()
        options.log_severity_level = 3
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
        options.enable_cpu_mem_arena = False
        options.enable_mem_pattern = False
        options.intra_op_num_threads = 2
        options.add_session_config_entry("session.disable_prepacking", "1")
        session = ort.InferenceSession(str(tapped), options, providers=["CPUExecutionProvider"])
        cache = {item.name: np.zeros((1, 2, 0, 128), np.float32)
                 for item in session.get_inputs() if item.name.startswith("past_key_values.")}
        position = 0
        results, arrays, generated = [], {}, []
        for index in range(steps):
            ids = prompt["promptIds"] if index == 0 else [
                prompt["continuation"][index - 1] if browser_ids is None and index < 3 else generated[-1]
            ]
            feeds = {**cache, "input_ids": np.array([ids], np.int64),
                     "position_ids": np.arange(position, position + len(ids), dtype=np.int64)[None, :],
                     "attention_mask": np.ones((1, position + len(ids)), np.int64)}
            names = [out.name for out in session.get_outputs()]
            outputs = dict(zip(names, session.run(names, feeds), strict=True))
            for key in cache:
                cache[key] = outputs[key.replace("past_key_values.", "present.")]
            for label, key in (("embedding", embedding), ("hidden", hidden), ("logits", "logits"),
                               ("key0", "present.0.key"), ("value27", "present.27.value")):
                if index < 3:
                    arrays[f"{index}_{label}"] = outputs[key]
            logits = outputs["logits"][0, -1]
            if not np.isfinite(logits).all() or not np.any(logits):
                raise ValueError(f"Invalid logits at native decode step {index + 1}")
            results.append({"topId": int(np.argmax(logits)), "top": float(logits.max()), "nonzero": int(np.count_nonzero(logits))})
            generated.append(results[-1]["topId"])
            position += len(ids)
            print(json.dumps(results[-1]), flush=True)
            if (browser_ids is not None or index >= 2) and generated[-1] == 151645:
                break
        np.savez(args.output, **arrays)
        comparisons = []
        for index in range(min(3, len(generated))):
            row = {}
            for name, size in (("embedding", 1536), ("hidden", 1536), ("logits", 151936),
                               ("key0", 128), ("value27", 128)):
                values = arrays[f"{index}_{name}"].reshape(-1)[-size:]
                stride = 149 if name == "logits" else 1
                row[name] = {"sample": values[::stride].tolist(), "stride": stride,
                             "topId": int(np.argmax(values))}
            comparisons.append(row)
        args.output.with_suffix(".json").write_text(json.dumps(comparisons), encoding="utf-8")
        report = {"results": results, "generatedIds": generated, "physicalBytes": peak}
        if browser_ids is not None:
            report.update({"browserIds": browser_ids, "exactBrowserTokenMatch": browser_ids == generated})
        args.output.with_name(args.output.stem + "-result.json").write_text(
            json.dumps(report, indent=2) + "\n", encoding="utf-8"
        )
        print(json.dumps(report), flush=True)
        if browser_ids is not None and browser_ids != generated:
            raise SystemExit(1)
    finally:
        stop.set()
        watchdog.join()


if __name__ == "__main__":
    main()
