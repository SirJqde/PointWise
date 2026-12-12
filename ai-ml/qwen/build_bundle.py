"""Create a reproducible Colab ZIP, then check extraction, manifest and native tokenization."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parent
cache = root.parent / ".cache" / "qwen"
paths = {"COLAB.md": root / "COLAB.md"}
for directory, names in {
    "data": ("train.jsonl", "validation.jsonl", "test.jsonl", "manifest.json", "statistics.json"),
    "training": ("train_qlora.py", "verify_colab.py", "requirements.txt", "requirements-linux-py312.lock", "token_lengths.json"),
    "tokenizer": ("config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json", "LICENSE"),
}.items():
    source = cache / "upstream-tokenizer" if directory == "tokenizer" else root / directory
    paths.update({f"{directory}/{name}": source / name for name in names})

parser = argparse.ArgumentParser()
parser.add_argument("--output", type=Path, default=root / "PointWise-Qwen-Colab.zip")
args = parser.parse_args()
archive_path = args.output.resolve()
contents = {name: path.read_bytes() for name, path in paths.items()}
hashes = {name: sha256(data).hexdigest() for name, data in contents.items()}
contents["bundle-sha256.json"] = (json.dumps(hashes, indent=2) + "\n").encode()
with TemporaryDirectory(dir=cache) as temporary:
    directory = Path(temporary)
    staged = directory / archive_path.name
    with ZipFile(staged, "w") as archive:
        for name, data in sorted(contents.items()):
            info = ZipInfo(name)
            archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(staged) as archive:
        assert archive.testzip() is None and set(archive.namelist()) == set(contents)
        archive.extractall(directory)
    assert all(sha256((directory / name).read_bytes()).hexdigest() == value for name, value in hashes.items())
    for name in ("train_qlora.py", "verify_colab.py"):
        path = directory / "training" / name
        compile(path.read_text(encoding="utf-8-sig"), str(path), "exec")
    preflight = directory / "fresh-preflight"
    subprocess.run([sys.executable, str(directory / "training" / "train_qlora.py"), "preflight",
                    "--tokenizer", str(directory / "tokenizer"), "--output", str(preflight)], check=True)
    assert (preflight / "token_lengths.json").read_bytes() == contents["training/token_lengths.json"]
    staged.replace(archive_path)
print(f"Verified {archive_path} ({archive_path.stat().st_size:,} bytes)")
