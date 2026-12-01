#!/usr/bin/env python3
import argparse
import shutil
from pathlib import Path
from huggingface_hub import hf_hub_download

MODELS = {
    "minilm": "Xenova/all-MiniLM-L6-v2",
    "e5": "Xenova/multilingual-e5-small",
    "bge": "Xenova/bge-small-en-v1.5",
    "cross": "Xenova/ms-marco-MiniLM-L-6-v2",
}

FILES = [
    "config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "special_tokens_map.json",
    "vocab.txt",
    "onnx/model_quantized.onnx",
]


def main():
    parser = argparse.ArgumentParser(description="Bundle quantized ONNX model into public/models/")
    parser.add_argument("--model", choices=list(MODELS.keys()), default="bge")
    args = parser.parse_args()

    repo_id = MODELS[args.model]
    dest_root = Path("public/models") / repo_id
    dest_root.mkdir(parents=True, exist_ok=True)

    for filename in FILES:
        try:
            cached = hf_hub_download(repo_id=repo_id, filename=filename)
        except Exception as err:
            if filename in ("vocab.txt", "special_tokens_map.json"):
                continue
            raise RuntimeError(f"Failed to download {repo_id}/{filename}: {err}") from err

        target = dest_root / filename
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(cached, target)
        size_kb = target.stat().st_size / 1024
        print(f"Copied {target} ({size_kb:.1f} KB)")

    print(f"Done! Bundled {repo_id} into {dest_root}")


if __name__ == "__main__":
    main()
