"""Train the PointWise adapter in the notebook process that already owns the model."""
from collections import Counter
from importlib.metadata import version
from pathlib import Path
import random
from time import monotonic

from train_qlora import IGNORE, dump, encode_record, evaluate, read_data


def run_live(model, tokenizer, data_dir, output_dir, *, budget_minutes=120,
             base_revision=None, smoke_only=False):
    import bitsandbytes as bnb
    import torch
    from unsloth import FastModel

    if budget_minutes <= 0:
        raise ValueError("budget_minutes must be positive")
    if not torch.cuda.is_available() or "T4" not in torch.cuda.get_device_name():
        raise RuntimeError("Expected the live Colab Tesla T4 runtime")
    configs = model.peft_config
    if len(configs) != 1:
        raise ValueError("Expected one initialized PEFT adapter")
    config = next(iter(configs.values()))
    if (config.r, config.lora_alpha) != (16, 32):
        raise ValueError("Expected LoRA rank 16 and alpha 32")
    if not any(type(m).__name__ == "Linear4bit" for m in model.modules()):
        raise ValueError("Expected a bitsandbytes 4-bit model")
    loaded_revision = getattr(model.config, "_commit_hash", None) or getattr(config, "revision", None)
    if loaded_revision and base_revision and base_revision != loaded_revision:
        raise ValueError("Supplied base revision differs from loaded model")
    revision = loaded_revision or base_revision
    if not revision or len(revision) != 40 or any(c not in "0123456789abcdef" for c in revision):
        raise ValueError("Pass the exact commit SHA from the original model load as base_revision")
    tokenizer = getattr(tokenizer, "tokenizer", tokenizer)
    device = model.get_input_embeddings().weight.device
    if device.type != "cuda":
        raise RuntimeError("Expected model inputs on the GPU")

    splits, hashes = read_data(Path(data_dir))
    features, token_lengths = {}, {}
    for split, records in splits.items():
        token_lengths[split] = []
        # Verify test lengths and masking without running model evaluation on it.
        for record, meta in records:
            try:
                feature = encode_record(tokenizer, record)
            except ValueError as error:
                raise ValueError(f"{meta['id']}: {error}") from error
            token_lengths[split].append(len(feature["input_ids"]))
            if split != "test":
                features[meta["id"]] = feature

    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=False)
    metadata = {
        "base_model": config.base_model_name_or_path, "base_revision": revision,
        "dataset_sha256": hashes, "gpu": torch.cuda.get_device_name(), "max_sequence": 2048,
        "lr": 1e-4, "micro_batch": 1, "gradient_accumulation": 8, "target_steps": 50,
        "optimizer": "AdamW8bit", "fp16_autocast": True, "adapter_dtype": "float32",
        "budget_minutes": budget_minutes, "seed": 42, "lora_rank": 16, "lora_alpha": 32,
        "packages": {name: version(name) for name in ("unsloth", "torch", "transformers", "peft", "bitsandbytes")},
        "token_lengths": {split: {"count": len(lengths), "min": min(lengths), "max": max(lengths)}
                          for split, lengths in token_lengths.items()}
    }
    dump(output / "metadata.json", metadata)
    params = []
    for name, parameter in model.named_parameters():
        if parameter.requires_grad:
            if "lora_" not in name:
                raise ValueError(f"Unexpected trainable tensor: {name}")
            parameter.data = parameter.data.float()
            params.append(parameter)
    if not params:
        raise ValueError("No trainable adapter tensors")
    metadata["trainable_parameters"] = sum(p.numel() for p in params)

    validation = splits["validation"]
    representative = []
    seen = Counter()
    for row, meta in validation:
        if seen[meta["task"]] < 2:
            representative.append((row, meta))
            seen[meta["task"]] += 1
    representative_features = [features[meta["id"]] for _, meta in representative]

    def comparison(name):
        FastModel.for_inference(model)
        dump(output / (name + ".json"), evaluate(model, tokenizer, representative, representative_features))

    started = monotonic()
    comparison("before")
    FastModel.for_training(model)
    if not getattr(model, "is_gradient_checkpointing", False):
        model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    metadata["gradient_checkpointing"] = bool(model.is_gradient_checkpointing)
    model.train()
    optimizer = bnb.optim.AdamW8bit(params, lr=1e-4)
    scaler = torch.amp.GradScaler("cuda", init_scale=128)
    torch.manual_seed(42)
    order = [features[meta["id"]] for _, meta in splits["train"]]
    random.Random(42).shuffle(order)

    def supervised_count(feature):
        return sum(label != IGNORE for label in feature["labels"])

    def loss_for(feature):
        batch = {key: torch.tensor([value], device=device) for key, value in feature.items()}
        with torch.autocast("cuda", dtype=torch.float16):
            loss = model(**batch, use_cache=False).loss
        if not torch.isfinite(loss).item():
            raise FloatingPointError("Non-finite FP16 loss")
        return loss

    @torch.no_grad()
    def validation_loss():
        model.eval()
        total = sum(supervised_count(row) for row in representative_features)
        loss = sum(loss_for(row).item() * supervised_count(row) for row in representative_features) / total
        model.train()
        return loss

    def save(step, name):
        path = output / name
        model.save_pretrained(path)
        tokenizer.save_pretrained(path)
        dump(path / "pointwise_metadata.json", {**metadata, "optimizer_step": step})

    free_before, total_vram = torch.cuda.mem_get_info()
    initial_allocated = torch.cuda.memory_allocated()
    torch.cuda.reset_peak_memory_stats()
    logs = []
    durations = []
    smoke_tokens = 0
    for start in range(0, len(order), 8):
        step = start // 8 + 1
        group = order[start:start + 8]
        tokens = sum(supervised_count(row) for row in group)
        step_start = monotonic()
        optimizer.zero_grad(set_to_none=True)
        step_loss = 0.0
        for row in group:
            weighted = loss_for(row) * (supervised_count(row) / tokens)
            step_loss += weighted.detach().item()
            scaler.scale(weighted).backward()
        scaler.unscale_(optimizer)
        gradients = [parameter for parameter in params if parameter.grad is not None]
        if not gradients:
            raise FloatingPointError("Adapter received no gradients")
        norm = torch.nn.utils.clip_grad_norm_(gradients, 1.0, error_if_nonfinite=True)
        scaler.step(optimizer)
        scaler.update()
        if not all(torch.isfinite(parameter).all().item() for parameter in params):
            raise FloatingPointError("Non-finite adapter weight after optimizer step")
        torch.cuda.synchronize()
        seconds = monotonic() - step_start
        durations.append(seconds)
        if step <= 2:
            smoke_tokens += sum(len(row["input_ids"]) for row in group)
        entry = {"step": step, "train_loss": step_loss, "grad_norm": norm.item(), "seconds": seconds}
        if step in (2, 10, 25, 50):
            entry["validation_loss"] = validation_loss()
        logs.append(entry)
        dump(output / "training_log.json", logs)
        print(entry, flush=True)
        if step == 2:
            step_estimate = max(durations)
            estimate = {
                "mean_step_seconds": sum(durations) / 2,
                "training_tokens_per_second": smoke_tokens / sum(durations),
                "estimated_remaining_optimizer_minutes": step_estimate * 48 / 60,
                "elapsed_minutes": (monotonic() - started) / 60,
                "budget_minutes": budget_minutes,
                "epoch_fits_estimate": monotonic() - started + step_estimate * 48 <= budget_minutes * 60,
                "peak_allocated_gib": torch.cuda.max_memory_allocated() / 2**30,
                "peak_reserved_gib": torch.cuda.max_memory_reserved() / 2**30,
                "start_allocated_gib": initial_allocated / 2**30,
                "start_free_gib": free_before / 2**30,
                "total_vram_gib": total_vram / 2**30
            }
            dump(output / "smoke.json", estimate)
            save(step, "adapter-step-2")
            print(estimate, flush=True)
            if smoke_only:
                break
        elif step in (10, 25, 50):
            save(step, f"adapter-step-{step}")
        # Leave time for saving and the same eight validation generations.
        measured_overhead = max(60, (monotonic() - started - sum(durations)) / 2)
        if step >= 2 and monotonic() - started + max(durations[-5:]) + measured_overhead >= budget_minutes * 60:
            break
    optimizer.zero_grad(set_to_none=True)
    del optimizer
    step = logs[-1]["step"]
    metadata["completed_steps"] = step
    metadata["optimizer_seconds"] = sum(durations)
    dump(output / "metadata.json", metadata)
    save(step, "adapter")
    comparison("after")
    return metadata
