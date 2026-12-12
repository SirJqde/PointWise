"""Build a conventional merged checkpoint for a separate native or ONNX export."""
import argparse
import json
from pathlib import Path
import re


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("base", type=Path, help="Existing full-precision Hugging Face snapshots/<SHA> path")
    parser.add_argument("adapter", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    run = json.loads((args.adapter / "pointwise_metadata.json").read_text(encoding="utf-8"))
    revision = run["base_revision"]
    if not re.fullmatch(r"[0-9a-f]{40}", revision) or args.base.name != revision or args.base.parent.name != "snapshots":
        raise ValueError("Use the exact full-precision base snapshot recorded by training")
    if args.output.exists():
        raise FileExistsError(args.output)

    import torch
    from peft import PeftModel
    from transformers import AutoModelForImageTextToText, AutoProcessor

    with torch.no_grad():
        base = AutoModelForImageTextToText.from_pretrained(
            args.base, dtype=torch.float32, local_files_only=True, low_cpu_mem_usage=True
        )
        if getattr(base, "is_quantized", False):
            raise ValueError("Merging requires original full-precision weights")
        model = PeftModel.from_pretrained(base, args.adapter, is_trainable=False, local_files_only=True)
        model = model.merge_and_unload(safe_merge=True)
        args.output.mkdir(parents=True, exist_ok=False)
        model.to(dtype=torch.bfloat16).save_pretrained(args.output, safe_serialization=True)
    processor = AutoProcessor.from_pretrained(args.base, local_files_only=True)
    processor.save_pretrained(args.output)
    # Preserve the non-thinking tokenizer template used by the actual training run.
    from transformers import AutoTokenizer
    tokenizer = AutoTokenizer.from_pretrained(args.adapter, local_files_only=True)
    tokenizer.save_pretrained(args.output)
    (args.output / "pointwise_metadata.json").write_text(json.dumps(run, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
