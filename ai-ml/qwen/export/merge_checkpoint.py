"""Merge against the pinned unquantized Qwen snapshot used for NF4 training."""
import argparse
from hashlib import file_digest
import json
from pathlib import Path

from train_qlora import MODEL, REVISION, UPSTREAM


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("base", type=Path)
    parser.add_argument("adapter", type=Path)
    parser.add_argument("merged", type=Path)
    args = parser.parse_args()
    provenance = json.loads((args.adapter / "pointwise_metadata.json").read_text(encoding="utf-8"))
    if (provenance["model"], provenance["revision"], provenance["upstream"]) != (MODEL, REVISION, UPSTREAM):
        raise ValueError("Adapter provenance does not match the pinned Qwen checkpoint")
    if not args.merged.parent.is_dir() or args.merged.exists():
        raise FileExistsError("Choose a fresh merged checkpoint path with an existing parent")
    with (args.base / UPSTREAM["weights"]).open("rb") as file:
        if file_digest(file, "sha256").hexdigest() != UPSTREAM["sha256"]:
            raise ValueError("Upstream safetensors did not match the recorded full-precision hash")

    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer

    with torch.no_grad():
        base = AutoModelForCausalLM.from_pretrained(args.base, torch_dtype=torch.float32, trust_remote_code=False,
                                                   local_files_only=True, low_cpu_mem_usage=True)
        if base.config.model_type != "qwen2" or getattr(base, "is_quantized", False):
            raise ValueError("Expected original unquantized Qwen2 weights")
        model = PeftModel.from_pretrained(base, args.adapter, is_trainable=False, local_files_only=True)
        merged = model.merge_and_unload(safe_merge=True)
        args.merged.mkdir()
        merged.save_pretrained(args.merged, safe_serialization=True)
    tokenizer = AutoTokenizer.from_pretrained(args.base, local_files_only=True, trust_remote_code=False)
    fine_tuned_tokenizer = AutoTokenizer.from_pretrained(args.adapter, local_files_only=True, trust_remote_code=False)
    if tokenizer.chat_template != fine_tuned_tokenizer.chat_template or tokenizer.get_vocab() != fine_tuned_tokenizer.get_vocab():
        raise ValueError("Adapter tokenizer does not match the upstream tokenizer")
    tokenizer.save_pretrained(args.merged)
    with (args.adapter / "adapter_model.safetensors").open("rb") as file:
        provenance["adapter_sha256"] = file_digest(file, "sha256").hexdigest()
    (args.merged / "pointwise_metadata.json").write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
