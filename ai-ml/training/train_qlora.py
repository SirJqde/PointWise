"""Run only in a prepared Colab T4 runtime. Importing this file does not load a model."""
import argparse
from collections import Counter
from hashlib import sha256
from importlib.metadata import version
import json
import math
from pathlib import Path

MODEL = "unsloth/gemma-4-E2B-it"
MAX_LENGTH = 2048
MAX_NEW_TOKENS = 256
SEED = 42
TURN_END = "<turn|>"
IGNORE = -100
SPLIT_SIZES = {"train": 400, "validation": 50, "test": 50}


def dump(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")


def read_data(directory):
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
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
    return splits, hashes


def encode_record(tokenizer, row):
    messages = row["messages"]
    if [message["role"] for message in messages] != ["system", "user", "assistant"]:
        raise ValueError("Expected system, user, assistant")
    answer = messages[-1]["content"]
    if not isinstance(json.loads(answer), dict):
        raise ValueError("Expected one assistant JSON object")

    prefix = tokenizer.apply_chat_template(
        messages[:-1], tokenize=False, enable_thinking=False, add_generation_prompt=True
    )
    rendered = tokenizer.apply_chat_template(
        messages, tokenize=False, enable_thinking=False, add_generation_prompt=False
    )
    # The native generation prefix must agree exactly with the supervised turn.
    if rendered.rstrip() != prefix + answer + TURN_END:
        raise ValueError("Gemma template changed the prefix, assistant answer, or stop token")
    prompt_ids = tokenizer.encode(prefix, add_special_tokens=False, truncation=False)
    # Encode on either side of the loss boundary to preserve exact serving prefix IDs
    # even when a BPE token could merge the last prompt character with the answer.
    answer_ids = tokenizer.encode(answer + TURN_END, add_special_tokens=False, truncation=False)
    turn_id = tokenizer.convert_tokens_to_ids(TURN_END)
    ids = prompt_ids + answer_ids
    if (not prompt_ids or len(answer_ids) < 2 or answer_ids[-1] != turn_id
            or tokenizer.decode(answer_ids, skip_special_tokens=False, clean_up_tokenization_spaces=False) != answer + TURN_END
            or tokenizer.decode(ids, skip_special_tokens=False, clean_up_tokenization_spaces=False) != rendered.rstrip()):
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

    model.eval()
    turn_id = tokenizer.convert_tokens_to_ids(TURN_END)
    reports = []
    totals = {}
    for (record, meta), encoded in zip(records, encodings, strict=True):
        prefix = [token for token, label in zip(encoded["input_ids"], encoded["labels"], strict=True)
                  if label == IGNORE]
        input_ids = torch.tensor([prefix], device=model.get_input_embeddings().weight.device)
        with torch.inference_mode():
            generated = model.generate(input_ids=input_ids, attention_mask=torch.ones_like(input_ids),
                                       max_new_tokens=MAX_NEW_TOKENS, do_sample=False,
                                       eos_token_id=turn_id, pad_token_id=tokenizer.pad_token_id,
                                       use_cache=True)[0, len(prefix):].tolist()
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
        checks["allAutomated"] = all(checks.values())
        task_metrics = totals.setdefault(meta["task"], {})
        for key, passed in checks.items():
            metric = task_metrics.setdefault(key, {"passed": 0, "total": 0})
            metric["passed"] += int(passed)
            metric["total"] += 1
        reports.append({**meta, "checks": checks, "content": text, "expected": expected})
    return {"metrics": totals, "rows": reports}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["smoke", "train"])
    parser.add_argument("--data", type=Path, default=Path(__file__).resolve().parents[1] / "data")
    parser.add_argument("--output", type=Path, required=True, help="Persistent output root shared by both stages")
    parser.add_argument("--revision", required=True, help="Exact Hugging Face model commit SHA")
    args = parser.parse_args()
    if len(args.revision) != 40 or any(c not in "0123456789abcdef" for c in args.revision):
        parser.error("--revision must be a lowercase 40-character commit SHA")

    from unsloth import FastModel
    from unsloth.chat_templates import get_chat_template
    import torch
    from datasets import Dataset
    from transformers import Trainer, TrainerCallback, TrainingArguments, set_seed

    if not torch.cuda.is_available() or "T4" not in torch.cuda.get_device_name(0):
        raise RuntimeError("Select a Tesla T4 GPU runtime in Colab")
    splits, hashes = read_data(args.data)
    provenance = {"model": MODEL, "revision": args.revision, "dataset_sha256": hashes,
                  "script_sha256": sha256(Path(__file__).read_bytes()).hexdigest(),
                  "gpu": torch.cuda.get_device_name(0),
                  "packages": {name: version(name) for name in
                               ("unsloth", "unsloth-zoo", "torch", "transformers", "peft", "bitsandbytes",
                                "accelerate", "datasets", "jsonschema")}}
    receipt = args.output / "smoke" / "passed.json"
    smoke = args.mode == "smoke"
    if not smoke and (not receipt.is_file() or json.loads(receipt.read_text(encoding="utf-8")) != provenance):
        raise RuntimeError("Run the smoke stage successfully with the same data, model, script and environment first")
    destination = args.output / args.mode
    destination.mkdir(parents=True, exist_ok=False)
    dump(destination / "provenance.json", provenance)
    set_seed(SEED)

    model, processor = FastModel.from_pretrained(
        model_name=MODEL, revision=args.revision, max_seq_length=MAX_LENGTH,
        dtype=torch.float16, load_in_4bit=True, full_finetuning=False,
        fast_inference=False, use_exact_model_name=True
    )
    if not any(type(module).__name__ == "Linear4bit" for module in model.modules()):
        raise RuntimeError("The model did not load with bitsandbytes 4-bit layers")
    tokenizer = get_chat_template(getattr(processor, "tokenizer", processor), chat_template="gemma-4")
    encoded = {}
    for split, rows in splits.items():
        encoded[split] = []
        for row, meta in rows:
            try:
                encoded[split].append(encode_record(tokenizer, row))
            except ValueError as error:
                raise ValueError(f"{meta['id']}: {error}") from error
    dump(destination / "token_lengths.json", {
        split: {"rows": len(rows), "max_sequence": max(len(row["input_ids"]) for row in rows),
                "max_assistant": max(sum(label != IGNORE for label in row["labels"]) for row in rows)}
        for split, rows in encoded.items()
    })

    if smoke:
        # A task-balanced training subset and one validation example per task.
        for split, limit in {"train": 8, "validation": 1, "test": 0}.items():
            counts = Counter()
            selected = []
            for i, (_, meta) in enumerate(splits[split]):
                task = meta["task"]
                if counts[task] < limit:
                    selected.append(i)
                    counts[task] += 1
            splits[split] = [splits[split][i] for i in selected]
            encoded[split] = [encoded[split][i] for i in selected]

    model = FastModel.get_peft_model(
        model, finetune_vision_layers=False, finetune_language_layers=True,
        finetune_attention_modules=True, finetune_mlp_modules=True, r=16, lora_alpha=32,
        lora_dropout=0, bias="none", use_gradient_checkpointing="unsloth", random_state=SEED
    )
    for name, parameter in model.named_parameters():
        if parameter.requires_grad:
            if "lora_" not in name:
                raise RuntimeError(f"Unexpected trainable base parameter: {name}")
            parameter.data = parameter.data.float()
    if not any(parameter.requires_grad for parameter in model.parameters()):
        raise RuntimeError("No trainable adapter parameters")

    evaluation_split = "validation" if smoke else "test"
    FastModel.for_inference(model)
    with model.disable_adapter():
        dump(destination / "before.json", evaluate(model, tokenizer, splits[evaluation_split], encoded[evaluation_split]))
    FastModel.for_training(model)

    class FiniteTrainer(Trainer):
        def compute_loss(self, model, inputs, return_outputs=False, **kwargs):
            result = super().compute_loss(model, inputs, return_outputs=return_outputs, **kwargs)
            loss = result[0] if return_outputs else result
            if not torch.isfinite(loss).item():
                raise FloatingPointError("Non-finite train or validation loss")
            return result

    class WatchTraining(TrainerCallback):
        def on_pre_optimizer_step(self, args, state, control, model=None, **kwargs):
            gradients = [p.grad for p in model.parameters() if p.requires_grad and p.grad is not None]
            if not gradients or not all(torch.isfinite(grad).all().item() for grad in gradients):
                raise FloatingPointError("Missing or non-finite adapter gradients")

        def on_step_end(self, args, state, control, model=None, **kwargs):
            if not all(torch.isfinite(p).all().item() for p in model.parameters() if p.requires_grad):
                raise FloatingPointError("Non-finite adapter weights")

        def on_evaluate(self, args, state, control, metrics=None, **kwargs):
            if not math.isfinite(metrics.get("eval_loss", math.nan)):
                raise FloatingPointError("Missing or non-finite validation loss")

    def collate(rows):
        if tokenizer.pad_token_id is None:
            raise ValueError("Gemma tokenizer has no padding token")
        return {key: torch.tensor(value, dtype=torch.long)
                for key, value in pad_batch(rows, tokenizer.pad_token_id).items()}

    trainer = FiniteTrainer(
        model=model, processing_class=tokenizer, data_collator=collate,
        train_dataset=Dataset.from_list(encoded["train"]), eval_dataset=Dataset.from_list(encoded["validation"]),
        callbacks=[WatchTraining()],
        args=TrainingArguments(
            output_dir=str(destination / "checkpoints"), num_train_epochs=1,
            max_steps=2 if smoke else -1, per_device_train_batch_size=1, per_device_eval_batch_size=1,
            gradient_accumulation_steps=8, learning_rate=1e-4,
            fp16=True, bf16=False, tf32=False, max_grad_norm=1.0,
            optim="adamw_8bit", logging_steps=1, logging_nan_inf_filter=False,
            eval_strategy="steps", eval_steps=1 if smoke else 10,
            save_strategy="steps", save_steps=1 if smoke else 10, save_total_limit=2,
            prediction_loss_only=True, report_to="none", seed=SEED, data_seed=SEED
        )
    )
    trainer.evaluate()
    result = trainer.train()
    if not math.isfinite(result.training_loss) or trainer.state.global_step != (2 if smoke else 50):
        raise RuntimeError("Training did not finish the expected number of finite optimizer steps")
    trainer.evaluate()
    trainer.state.save_to_json(str(destination / "trainer_state.json"))
    trainer.save_model(str(destination / "adapter"))
    tokenizer.save_pretrained(destination / "adapter")
    FastModel.for_inference(model)
    dump(destination / "after.json", evaluate(model, tokenizer, splits[evaluation_split], encoded[evaluation_split]))
    if smoke:
        dump(receipt, provenance)


if __name__ == "__main__":
    main()
