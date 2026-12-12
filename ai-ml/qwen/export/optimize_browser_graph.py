"""Keep Qwen embedding bytes in place while bounding initializer and logits sizes."""
import argparse
import copy
from pathlib import Path

import onnx
from onnx import TensorProto, helper


def stabilize_rms_norm(model):
    """Match Qwen's FP32 RMS statistic, keeping the original FP16 weights and outputs."""
    graph = model.graph
    by_name = {node.name: node for node in graph.node}
    groups = {}
    replaced = set()
    for node in graph.node:
        prefix = node.name.removesuffix("/Pow")
        if node.op_type != "Pow" or not prefix.endswith(("/input_layernorm", "/post_attention_layernorm", "/norm")):
            continue
        chain = [node, *(by_name[prefix + "/" + name] for name in ("ReduceMean", "Add", "Sqrt", "Div", "Mul", "Mul_1"))]
        if [n.op_type for n in chain] != ["Pow", "ReduceMean", "Add", "Sqrt", "Div", "Mul", "Mul"]:
            raise ValueError(f"Unexpected RMS normalization chain: {prefix}")
        if any(chain[i].output[0] not in chain[i + 1].input for i in range(len(chain) - 1)):
            raise ValueError(f"Invalid RMS normalization chain inputs: {prefix}")
        x = prefix + "/pw_float"
        squared, mean, epsilon, variance, root, normalized, scaled = [
            prefix + "/pw_" + name for name in ("square", "mean", "epsilon", "variance", "root", "normalized", "scaled")
        ]
        weight = prefix + "/pw_weight"
        groups[node.name] = [
            helper.make_node("Cast", [node.input[0]], [x], to=TensorProto.FLOAT),
            helper.make_node("Mul", [x, x], [squared]),
            helper.make_node("ReduceMean", [squared], [mean], axes=[-1], keepdims=1),
            helper.make_node("Cast", [chain[2].input[1]], [epsilon], to=TensorProto.FLOAT),
            helper.make_node("Add", [mean, epsilon], [variance]),
            helper.make_node("Sqrt", [variance], [root]),
            helper.make_node("Div", [x, root], [normalized]),
            helper.make_node("Cast", [chain[-1].input[0]], [weight], to=TensorProto.FLOAT),
            helper.make_node("Mul", [normalized, weight], [scaled]),
            helper.make_node("Cast", [scaled], list(chain[-1].output), to=TensorProto.FLOAT16),
        ]
        replaced.update(member.name for member in chain)
    if len(groups) != 57:
        raise ValueError(f"Expected all 57 Qwen RMS norms, found {len(groups)}")
    nodes = list(graph.node)
    del graph.node[:]
    for node in nodes:
        if node.name in groups:
            graph.node.extend(groups[node.name])
        elif node.name not in replaced:
            graph.node.append(node)
    return model


def optimize(model, matmul=False):
    graph = model.graph
    embedding = next(tensor for tensor in graph.initializer if tensor.name == "model.embed_tokens.weight")
    gather, transpose = [node for node in graph.node if embedding.name in node.input]
    head = next(node for node in graph.node if node.name == "/lm_head/MatMul")
    if (gather.op_type, transpose.op_type, head.input[1], embedding.data_type, tuple(embedding.dims)) != (
        "Gather", "Transpose", transpose.output[0], TensorProto.FLOAT16, (151936, 1536)
    ):
        raise ValueError("Unexpected tied embedding or vocabulary output in the source graph")
    external = {entry.key: entry.value for entry in embedding.external_data}
    offset = int(external.get("offset", 0))
    rows, width = embedding.dims
    if int(external["length"]) != rows * width * 2:
        raise ValueError("Unexpected embedding data length")

    def const(name, dims, values):
        graph.initializer.append(helper.make_tensor(name, TensorProto.INT64, dims, values))
        return name

    graph.initializer.remove(embedding)
    lookup, projection, output_parts = [], [], []
    idx = gather.input[1]
    final = const("pw_final_token", [1], [-1])
    projection.append(helper.make_node("Gather", [head.input[0], final], ["pw_final_hidden"], axis=1))
    flat_shape = const("pw_flat_shape", [2], [-1, width])
    projection.append(helper.make_node("Reshape", ["pw_final_hidden", flat_shape], ["pw_final_flat"]))
    axis = const("pw_last_axis", [1], [-1])
    shard_rows = rows // 8
    logits_shape = const("pw_logits_shape", [3], [-1, 1, rows])
    for shard in range(8):
        name = f"pw_embed_{shard}"
        start = shard * shard_rows
        tensor = copy.deepcopy(embedding)
        tensor.name = name
        tensor.dims[0] = shard_rows
        for entry in tensor.external_data:
            if entry.key == "offset":
                entry.value = str(offset + start * width * 2)
            elif entry.key == "length":
                entry.value = str(shard_rows * width * 2)
        graph.initializer.append(tensor)
        lower = const(name + "_lower", [], [start])
        upper = const(name + "_upper", [], [start + shard_rows - 1])
        lookup.extend([
            helper.make_node("Clip", [idx, lower, upper], [name + "_global"]),
            helper.make_node("Sub", [name + "_global", lower], [name + "_local"]),
            helper.make_node("Gather", [name, name + "_local"], [name + "_value"], axis=0),
        ])
        selected = name + "_value"
        if shard:
            lookup.extend([
                helper.make_node("GreaterOrEqual", [idx, lower], [name + "_mask"]),
                helper.make_node("Unsqueeze", [name + "_mask", axis], [name + "_mask3"]),
                helper.make_node("Where", [name + "_mask3", name + "_value", previous],
                                 [gather.output[0] if shard == 7 else name + "_selected"]),
            ])
            selected = name + "_selected"
        previous = selected
        if matmul:
            projection.extend([
                helper.make_node("Transpose", [name], [name + "_transpose"], perm=[1, 0]),
                helper.make_node("MatMul", ["pw_final_flat", name + "_transpose"], [name + "_logits"]),
            ])
        else:
            projection.append(helper.make_node("Gemm", ["pw_final_flat", name], [name + "_logits"], transB=1))
        output_parts.append(name + "_logits")
    projection.extend([
        helper.make_node("Concat", output_parts, ["pw_flat_logits"], axis=-1),
        helper.make_node("Reshape", ["pw_flat_logits", logits_shape], list(head.output)),
    ])
    nodes = [node for node in graph.node]
    del graph.node[:]
    for node in nodes:
        if node.name == gather.name:
            graph.node.extend(lookup)
        elif node.name == head.name:
            graph.node.extend(projection)
        elif node.name != transpose.name:
            graph.node.append(node)
    logits = next(value for value in graph.output if value.name == "logits")
    logits.type.tensor_type.shape.dim[1].dim_value = 1
    return model


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("--matmul", action="store_true", help="Diagnostic projection without the transposed Gemm kernel")
    parser.add_argument("--trace", action="store_true", help="Expose embedding and final hidden state for numerical comparison")
    parser.add_argument("--stable-norm", action="store_true", help="Perform RMSNorm arithmetic in FP32")
    args = parser.parse_args()
    source = args.source / "onnx/model_q4f16.onnx"
    model = optimize(onnx.load(source, load_external_data=False), args.matmul)
    dest = source.with_name("model_sharded_matmul_q4f16.onnx" if args.matmul else "model_sharded_q4f16.onnx")
    if args.stable_norm:
        model = stabilize_rms_norm(model)
        dest = source.with_name("model_stable_q4f16.onnx")
    if args.trace:
        for name in ("/model/embed_tokens/Gather_output_0", "pw_final_hidden", "/model/layers.27/Add_1_output_0"):
            model.graph.output.append(helper.make_tensor_value_info(name, TensorProto.FLOAT16, [1, None, 1536]))
        statistic = "/model/norm/pw_mean" if args.stable_norm else "/model/norm/ReduceMean_output_0"
        model.graph.node.append(helper.make_node("Cast", [statistic], ["pw_trace_rms_stat"], to=TensorProto.FLOAT))
        model.graph.output.append(helper.make_tensor_value_info("pw_trace_rms_stat", TensorProto.FLOAT, [1, None, 1]))
        dest = source.with_name("model_stable_trace_q4f16.onnx" if args.stable_norm else "model_trace_q4f16.onnx")
    onnx.save(model, dest)
    onnx.checker.check_model(str(dest))
    print(dest)


if __name__ == "__main__":
    main()
