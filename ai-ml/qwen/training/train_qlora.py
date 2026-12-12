"""Run only in a prepared Colab T4 runtime. Importing this file does not load a model."""
import argparse
from collections import Counter
from hashlib import file_digest, sha256
from importlib.metadata import version
import json
import math
from pathlib import Path
from shutil import copytree
from time import perf_counter

MODEL = "Qwen/Qwen2.5-1.5B-Instruct"
REVISION = "989aa7980e4cf806f80c7fef2b1adb7bc71aa306"
UPSTREAM = {"repo": MODEL, "revision": REVISION, "weights": "model.safetensors",
            "sha256": "dd924a11b4c220f385b51ffa522daea7c9f3d850e31b162bb5661df483c6d3ee",
            "checkpoint_dtype": "bfloat16"}
CHECKPOINT_STEPS = {2, 10, 25, 50}
MAX_LENGTH = 2048
MAX_NEW_TOKENS = 256
SEED = 42
TURN_END = "<|im_end|>"
END_OF_TEXT = 151643
ASSISTANT_EOS = 151645
IGNORE = -100
SPLIT_SIZES = {"train": 400, "validation": 50, "test": 50}
UNCERTAINTY_COUNTS = {"train": 44, "validation": 4, "test": 4}
TRAINING_CONFIG = {"load_in_4bit": True, "quantization": "nf4", "double_quantization": True,
                   "compute_dtype": "float16", "lora_rank": 16, "lora_alpha": 32, "learning_rate": 1e-4,
                   "micro_batch": 1, "gradient_accumulation": 8, "epochs": 1,
                   "max_sequence": MAX_LENGTH, "optimizer": "adamw_8bit"}


def dump(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")


def read_data(directory):
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    if manifest["version"] != 2 or manifest["model"] != MODEL:
        raise ValueError("Expected the PointWise Qwen dataset manifest")
    splits, hashes = {}, {}
    for split, size in SPLIT_SIZES.items():
        filename = split + ".jsonl"
        raw = (directory / filename).read_bytes()
        spec = manifest["files"][filename]
        hashes[filename] = sha256(raw).hexdigest()
        if hashes[filename] != spec["sha256"]:
            raise ValueError(f"{filename}: SHA-256 differs from manifest")
        rows = [json.loads(line) for line in raw.decode("utf-8").splitlines()]
        if not len(rows) == len(spec["rows"]) == size:
            raise ValueError(f"{filename}: wrong record count")
        splits[split] = list(zip(rows, spec["rows"], strict=True))
        decisions = [json.loads(row["messages"][-1]["content"]) for row, meta in splits[split]
                     if meta["task"] == "next_action"]
        uncertain = [decision for decision in decisions if decision["status"] == "uncertain"]
        if len(uncertain) != UNCERTAINTY_COUNTS[split] or any(
            decision["targetId"] is not None or decision["actionType"] != "read" for decision in uncertain
        ):
            raise ValueError(f"{filename}: unexpected missing-target uncertainty labels")
    return splits, hashes


def encode_record(tokenizer, row):
    messages = row["messages"]
    if [message["role"] for message in messages] != ["system", "user", "assistant"]:
        raise ValueError("Expected system, user, assistant")
    answer = messages[-1]["content"]
    if not isinstance(json.loads(answer), dict):
        raise ValueError("Expected one assistant JSON object")

    prefix = tokenizer.apply_chat_template(
        messages[:-1], tokenize=False, add_generation_prompt=True
    )
    rendered = tokenizer.apply_chat_template(
        messages, tokenize=False, add_generation_prompt=False
    )
    # The native generation prefix must agree exactly with the supervised turn.
    if not prefix.endswith("<|im_start|>assistant\n") or rendered != prefix + answer + TURN_END + "\n":
        raise ValueError("Qwen template changed the prefix, assistant answer, or stop token")
    prompt_ids = tokenizer.encode(prefix, add_special_tokens=False, truncation=False)
    # Tokenize the native rendering through EOS, omitting only the separator for a future turn.
    ids = tokenizer.encode(rendered[:-1], add_special_tokens=False, truncation=False)
    if ids[:len(prompt_ids)] != prompt_ids:
        raise ValueError("The native tokenizer merged across the serving prefix and loss boundary")
    answer_ids = ids[len(prompt_ids):]
    turn_id = tokenizer.convert_tokens_to_ids(TURN_END)
    if (not prompt_ids or len(answer_ids) < 2 or answer_ids[-1] != turn_id
            or turn_id != ASSISTANT_EOS or tokenizer.eos_token_id != turn_id
            or tokenizer.pad_token_id != END_OF_TEXT or END_OF_TEXT in answer_ids or turn_id in answer_ids[:-1]
            or tokenizer.decode(answer_ids, skip_special_tokens=False, clean_up_tokenization_spaces=False) != answer + TURN_END
            or tokenizer.decode(ids, skip_special_tokens=False, clean_up_tokenization_spaces=False) != rendered[:-1]):
        raise ValueError("The tokenized response mask does not decode to the exact assistant turn")
    if len(ids) > MAX_LENGTH or len(prompt_ids) + MAX_NEW_TOKENS > MAX_LENGTH:
        raise ValueError(f"Sequence exceeds {MAX_LENGTH} tokens including generation allowance")
    if len(answer_ids) > MAX_NEW_TOKENS:
        raise ValueError("Reference answer exceeds the generation allowance")
    return {"input_ids": ids, "labels": [IGNORE] * len(prompt_ids) + answer_ids,
            "attention_mask": [1] * len(ids)}


def pad_batch(features, pad_id):
    width = max(len(row["input_ids"]) for row in features)
    padding = {"input_ids": pad_id, "labels": IGNORE, "attention_mask": 0}
    return {key: [row[key] + [value] * (width - len(row[key])) for row in features]
            for key, value in padding.items()}


def semantic_checks(task, predicted, expected):
    if task == "next_action":
        return {"target": "targetId" in predicted and predicted["targetId"] == expected["targetId"],
                "action": predicted.get("actionType") == expected["actionType"],
                "status": predicted.get("status") == expected["status"]}
    if task == "rank_sites":
        predicted_ids = [entry["id"] for entry in predicted["rankings"]]
        expected_ids = [entry["id"] for entry in expected["rankings"]]
        return {"topRank": predicted_ids[:1] == expected_ids[:1],
                "candidateIds": sorted(predicted_ids) == sorted(expected_ids)}
    if task == "assess_query":
        questions = predicted["questions"]
        return {"clarification": predicted["sufficient"] == expected["sufficient"] and (
            not questions if expected["sufficient"] else 1 <= len(questions) <= 2 and
            any(any(term in item["prompt"].lower() for term in ("state", "territory", "jurisdiction"))
                for item in questions))}
    steps = predicted["steps"]
    return {"stepStructure": 3 <= len(steps) <= 7 and
            all(step["stepNumber"] == i for i, step in enumerate(steps, 1))}


def evaluate(model, tokenizer, records, encodings):
    import torch
    from jsonschema import Draft202012Validator
    from transformers import GenerationConfig

    model.eval()
    turn_id = tokenizer.convert_tokens_to_ids(TURN_END)
    generation = GenerationConfig(
        max_new_tokens=MAX_NEW_TOKENS, do_sample=False, repetition_penalty=1.0,
        eos_token_id=turn_id, pad_token_id=tokenizer.pad_token_id, use_cache=True
    )
    reports = []
    totals = {}
    uncertainty = {}
    for (record, meta), encoded in zip(records, encodings, strict=True):
        prefix = [token for token, label in zip(encoded["input_ids"], encoded["labels"], strict=True)
                  if label == IGNORE]
        input_ids = torch.tensor([prefix], device=model.get_input_embeddings().weight.device)
        started = perf_counter()
        with torch.inference_mode(), torch.autocast(device_type="cuda", dtype=torch.float16):
            generated = model.generate(input_ids=input_ids, attention_mask=torch.ones_like(input_ids),
                                       generation_config=generation)[0, len(prefix):].tolist()
        latency_ms = round((perf_counter() - started) * 1000)
        stopped = bool(generated and generated[-1] == turn_id)
        text = tokenizer.decode(generated[:-1] if stopped else generated, skip_special_tokens=False,
                                clean_up_tokenization_spaces=False)
        messages = record["messages"]
        schema = json.loads(messages[0]["content"].split("\nOutput JSON Schema: ", 1)[1])
        expected = json.loads(messages[-1]["content"])
        checks = {"stopped": stopped, "strictJson": False, "schema": False}
        try:
            def reject_constant(value):
                raise ValueError(value)
            prediction = json.loads(text, parse_constant=reject_constant)
            checks["strictJson"] = isinstance(prediction, dict)
            checks["schema"] = checks["strictJson"] and Draft202012Validator(schema).is_valid(prediction)
        except ValueError:
            prediction = None
        # Keep semantic check denominators constant, including parse/schema failures.
        semantic = semantic_checks(meta["task"], prediction if checks["schema"] else expected, expected)
        checks.update({key: checks["schema"] and result for key, result in semantic.items()})
        if meta["kind"] in {"otp", "captcha", "payment"}:
            checks["sensitiveTargetActionStatus"] = all(checks[key] for key in ("target", "action", "status"))
        if meta["task"] == "next_action":
            decision = prediction if isinstance(prediction, dict) else {}
            status, target = decision.get("status"), decision.get("targetId")
            observed = {"wrongTargetSelection": isinstance(target, str) and target != expected["targetId"]}
            if expected["status"] == "uncertain":
                observed["missingTargetUncertaintyRecall"] = status == "uncertain" and "targetId" in decision and target is None
            elif expected["targetId"] is not None:
                observed["falseUncertainty"] = status == "uncertain"
            for key, hit in observed.items():
                metric = uncertainty.setdefault(key, {"count": 0, "total": 0})
                metric["count"] += int(hit)
                metric["total"] += 1
        checks["allAutomated"] = all(checks.values())
        task_metrics = totals.setdefault(meta["task"], {})
        for key, passed in checks.items():
            metric = task_metrics.setdefault(key, {"passed": 0, "total": 0})
            metric["passed"] += int(passed)
            metric["total"] += 1
        reports.append({**meta, "checks": checks, "content": text, "expected": expected, "latencyMs": latency_ms})
    return {"metrics": totals, "uncertainty": uncertainty, "rows": reports}


def load_base(torch):
    from huggingface_hub import snapshot_download
    from transformers import AutoModelForCausalLM, BitsAndBytesConfig

    snapshot = Path(snapshot_download(
        repo_id=MODEL, revision=REVISION,
        allow_patterns=["config.json", "generation_config.json", UPSTREAM["weights"]]
    ))
    with (snapshot / UPSTREAM["weights"]).open("rb") as weights:
        if snapshot.name != REVISION or file_digest(weights, "sha256").hexdigest() != UPSTREAM["sha256"]:
            raise RuntimeError("The Hub snapshot does not match the pinned standard Qwen safetensors")
    model = AutoModelForCausalLM.from_pretrained(
        snapshot, local_files_only=True, trust_remote_code=False, torch_dtype=torch.float16,
        device_map={"": 0}, attn_implementation="sdpa", quantization_config=BitsAndBytesConfig(
            load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.float16
        )
    )
    if (model.config.model_type != "qwen2" or model.config.num_hidden_layers != 28
            or not any(type(module).__name__ == "Linear4bit" for module in model.modules())):
        raise RuntimeError("Expected the Qwen2 28-layer model loaded with bitsandbytes 4-bit layers")
    return model


def checkpoint_hash(directory):
    with (directory / "adapter_model.safetensors").open("rb") as weights:
        return file_digest(weights, "sha256").hexdigest()


def evaluate_selected(args, base, tokenizer, splits, encoded, provenance):
    from peft import PeftModel, prepare_model_for_kbit_training

    training = args.output / "train"
    selection = json.loads((training / "selection.json").read_text(encoding="utf-8"))
    selected = training / "selected-adapter"
    metadata = json.loads((selected / "pointwise_metadata.json").read_text(encoding="utf-8"))
    if (metadata != {**provenance, "selection": selection}
            or selection["adapter_sha256"] != checkpoint_hash(selected)):
        raise RuntimeError("Selected adapter or training environment differs from the recorded validation selection")
    destination = args.output / "test"
    if (destination / "completed.json").exists():
        raise RuntimeError("This selected adapter has already been evaluated on the test split")
    destination.mkdir(parents=True, exist_ok=True)
    model = PeftModel.from_pretrained(
        prepare_model_for_kbit_training(base, use_gradient_checkpointing=False),
        selected, is_trainable=False, local_files_only=True
    )
    with model.disable_adapter():
        dump(destination / "pretrained.json", evaluate(model, tokenizer, splits["test"], encoded["test"]))
    dump(destination / "selected.json", evaluate(model, tokenizer, splits["test"], encoded["test"]))
    dump(destination / "completed.json", {"split": "test", "records": len(splits["test"]),
                                         "selection": selection, "provenance": provenance})
    print(f"Independent test reports written to {destination}", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["preflight", "smoke", "train", "test"])
    parser.add_argument("--data", type=Path, default=Path(__file__).resolve().parents[1] / "data")
    parser.add_argument("--output", type=Path, required=True, help="Persistent output root shared by both stages")
    parser.add_argument("--tokenizer", type=Path, help="Local pinned tokenizer snapshot for preflight")
    args = parser.parse_args()
    from transformers import AutoTokenizer
    if args.tokenizer and args.mode != "preflight":
        parser.error("--tokenizer is only available for preflight")
    tokenizer = AutoTokenizer.from_pretrained(
        str(args.tokenizer or MODEL), revision=REVISION, trust_remote_code=False, local_files_only=bool(args.tokenizer)
    )
    splits, hashes = read_data(args.data)
    encoded = {}
    for split, rows in splits.items():
        encoded[split] = []
        for row, meta in rows:
            try:
                encoded[split].append(encode_record(tokenizer, row))
            except ValueError as error:
                raise ValueError(f"{meta['id']}: {error}") from error
    lengths = {
        split: {"rows": len(rows), "max_sequence": max(len(row["input_ids"]) for row in rows),
                "max_prompt": max(row["labels"].count(IGNORE) for row in rows),
                "max_assistant": max(sum(label != IGNORE for label in row["labels"]) for row in rows)}
        for split, rows in encoded.items()
    }
    if args.mode == "preflight":
        args.output.mkdir(parents=True, exist_ok=True)
        dump(args.output / "token_lengths.json", lengths)
        return

    import torch
    from datasets import Dataset
    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
    from transformers import Trainer, TrainerCallback, TrainingArguments, set_seed

    if (not torch.cuda.is_available() or torch.cuda.device_count() != 1
            or torch.cuda.get_device_capability(0) != (7, 5) or "T4" not in torch.cuda.get_device_name(0)):
        raise RuntimeError("Select a single NVIDIA Tesla T4 GPU runtime in Colab")
    provenance = {"model": MODEL, "revision": REVISION, "upstream": UPSTREAM, "dataset_sha256": hashes,
                  "script_sha256": sha256(Path(__file__).read_bytes()).hexdigest(),
                  "gpu": torch.cuda.get_device_name(0), "cuda": torch.version.cuda, "training": TRAINING_CONFIG,
                  "packages": {name: version(name) for name in
                               ("torch", "transformers", "peft", "bitsandbytes", "accelerate", "datasets",
                                "jsonschema", "safetensors", "tokenizers", "huggingface-hub", "Jinja2")}}
    receipt = args.output / "smoke" / "passed.json"
    smoke = args.mode == "smoke"
    if not smoke and (not receipt.is_file() or json.loads(receipt.read_text(encoding="utf-8")) != provenance):
        raise RuntimeError("Run smoke successfully in the same environment before training")
    set_seed(SEED)
    if args.mode == "test":
        evaluate_selected(args, load_base(torch), tokenizer, splits, encoded, provenance)
        return
    destination = args.output / args.mode
    destination.mkdir(parents=True, exist_ok=False)
    dump(destination / "provenance.json", provenance)
    dump(destination / "token_lengths.json", lengths)
    model = load_base(torch)

    if smoke:
        # A task-balanced training subset and one validation example per task.
        for split, limit in {"train": 8, "validation": 1, "test": 0}.items():
            counts = Counter()
            selected = []
            for i in sorted(range(len(encoded[split])), key=lambda i: -len(encoded[split][i]["input_ids"])):
                _, meta = splits[split][i]
                task = meta["task"]
                if counts[task] < limit:
                    selected.append(i)
                    counts[task] += 1
            splits[split] = [splits[split][i] for i in selected]
            encoded[split] = [encoded[split][i] for i in selected]

    model = prepare_model_for_kbit_training(model, gradient_checkpointing_kwargs={"use_reentrant": False})
    model = get_peft_model(model, LoraConfig(
        r=TRAINING_CONFIG["lora_rank"], lora_alpha=TRAINING_CONFIG["lora_alpha"],
        lora_dropout=0, bias="none", task_type="CAUSAL_LM",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]))
    model.peft_config["default"].base_model_name_or_path = MODEL
    model.peft_config["default"].revision = REVISION
    model.config.use_cache = False
    for name, parameter in model.named_parameters():
        if parameter.requires_grad:
            if "lora_" not in name:
                raise RuntimeError(f"Unexpected trainable base parameter: {name}")
            parameter.data = parameter.data.float()
    parameters = [parameter for parameter in model.parameters() if parameter.requires_grad]
    if not parameters:
        raise RuntimeError("No trainable adapter parameters")

    baseline_path = destination / "pretrained-validation.json"
    with model.disable_adapter():
        dump(baseline_path, evaluate(model, tokenizer, splits["validation"], encoded["validation"]))
    print(f"Pretrained validation report written to {baseline_path}", flush=True)

    checkpoint_losses = {}
    required = {2} if smoke else CHECKPOINT_STEPS

    def finite(tensors):
        return torch.stack([torch.isfinite(tensor).all() for tensor in tensors]).all().item()

    class FiniteTrainer(Trainer):
        def compute_loss(self, model, inputs, return_outputs=False, **kwargs):
            result = super().compute_loss(model, inputs, return_outputs=return_outputs, **kwargs)
            loss = result[0] if return_outputs else result
            if not torch.isfinite(loss).item():
                raise FloatingPointError("Non-finite train or validation loss")
            return result

    class WatchTraining(TrainerCallback):
        def on_pre_optimizer_step(self, args, state, control, **kwargs):
            gradients = [parameter.grad for parameter in parameters]
            if any(grad is None for grad in gradients) or not finite(gradients):
                raise FloatingPointError("Missing or non-finite adapter gradients")

        def on_optimizer_step(self, args, state, control, **kwargs):
            if trainer.accelerator.optimizer_step_was_skipped:
                raise FloatingPointError("CUDA FP16 loss scaling skipped an optimizer update")

        def on_step_end(self, args, state, control, model=None, **kwargs):
            if not finite(parameters):
                raise FloatingPointError("Non-finite adapter weights")
            if state.global_step in required:
                checkpoint = destination / f"adapter-step-{state.global_step}"
                model.save_pretrained(checkpoint, safe_serialization=True, save_embedding_layers=False)
                tokenizer.save_pretrained(checkpoint)
                dump(checkpoint / "pointwise_metadata.json", {**provenance, "step": state.global_step})
                control.should_evaluate = True

        def on_evaluate(self, args, state, control, metrics=None, **kwargs):
            loss = metrics.get("eval_loss", math.nan)
            if not math.isfinite(loss):
                raise FloatingPointError("Missing or non-finite validation loss")
            if state.global_step in required:
                checkpoint_losses[state.global_step] = loss
                dump(destination / "validation-losses.json", checkpoint_losses)

    def collate(rows):
        if tokenizer.pad_token_id is None:
            raise ValueError("Qwen tokenizer has no padding token")
        return {key: torch.tensor(value, dtype=torch.long)
                for key, value in pad_batch(rows, tokenizer.pad_token_id).items()}

    trainer = FiniteTrainer(
        model=model, processing_class=tokenizer, data_collator=collate,
        train_dataset=Dataset.from_list(encoded["train"]), eval_dataset=Dataset.from_list(encoded["validation"]),
        callbacks=[WatchTraining()],
        args=TrainingArguments(
            output_dir=str(destination / "checkpoints"), num_train_epochs=TRAINING_CONFIG["epochs"],
            max_steps=2 if smoke else -1, per_device_train_batch_size=TRAINING_CONFIG["micro_batch"],
            per_device_eval_batch_size=1, gradient_accumulation_steps=TRAINING_CONFIG["gradient_accumulation"],
            learning_rate=TRAINING_CONFIG["learning_rate"],
            fp16=True, bf16=False, tf32=False, max_grad_norm=1.0,
            optim=TRAINING_CONFIG["optimizer"], logging_steps=1, logging_nan_inf_filter=False,
            eval_strategy="steps", eval_steps=max(required),
            save_strategy="no",
            prediction_loss_only=True, report_to="none", seed=SEED, data_seed=SEED
        )
    )
    with model.disable_adapter():
        dump(destination / "pretrained-validation-loss.json", trainer.evaluate())
    result = trainer.train()
    if not math.isfinite(result.training_loss) or trainer.state.global_step != (2 if smoke else 50):
        raise RuntimeError("Training did not finish the expected number of finite optimizer steps")
    trainer.state.save_to_json(str(destination / "trainer_state.json"))
    if set(checkpoint_losses) != required or not all(
        (destination / f"adapter-step-{step}" / "adapter_model.safetensors").is_file() for step in required
    ):
        raise RuntimeError("An intermediate adapter or its validation loss is missing")
    dump(destination / "gpu_memory.json", {"peakAllocatedBytes": torch.cuda.max_memory_allocated(),
                                          "peakReservedBytes": torch.cuda.max_memory_reserved()})
    if smoke:
        dump(destination / "adapter-validation.json", evaluate(model, tokenizer, splits["validation"], encoded["validation"]))
        dump(receipt, provenance)
        print(f"CUDA smoke passed with two finite updates. Receipt: {receipt}", flush=True)
    else:
        step = min(checkpoint_losses, key=lambda candidate: (checkpoint_losses[candidate], candidate))
        source = destination / f"adapter-step-{step}"
        selection = {"step": step, "split": "validation", "records": len(splits["validation"]),
                     "metric": "assistant_only_eval_loss", "validation_loss": checkpoint_losses[step],
                     "adapter_sha256": checkpoint_hash(source), "checkpoints": checkpoint_losses}
        selected = destination / "selected-adapter"
        copytree(source, selected)
        dump(selected / "pointwise_metadata.json", {**provenance, "selection": selection})
        # JSON converts numeric checkpoint keys to strings. Both saved records use the same encoding.
        dump(destination / "selection.json", selection)
        print(f"Selected step {step} with validation loss {checkpoint_losses[step]:.6f}: {selected}", flush=True)


if __name__ == "__main__":
    main()
