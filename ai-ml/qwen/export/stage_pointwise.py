"""Stage a verified fine-tuned export with the PointWise extension source."""

import argparse
import hashlib
import json
from pathlib import Path
from shutil import copy2, copytree
from tempfile import TemporaryDirectory
from zipfile import ZIP_STORED, ZipFile


def verify(path, expected):
    with path.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    if actual != expected:
        raise ValueError(f"Export hash mismatch: {path.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.output.exists():
        raise FileExistsError(args.output)
    receipt = json.loads((args.export / "pointwise_export.json").read_text())
    selected = receipt["training"]["selection"]
    if selected["step"] != 50 or receipt["changed_projections"] <= 0 or receipt["ort_web"] != "1.29.0":
        raise ValueError("Expected the trained step-50 Qwen JSPI export")
    source = args.export / "build"
    relative_model = Path("models/qwen2.5-1.5b-instruct-external")
    repo = Path(__file__).resolve().parents[3]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.output.parent) as temp:
        package = Path(temp) / "package"
        build = package / "extension"
        copytree(repo / "extension", build)
        for directory, assets in ((relative_model, receipt["asset_sha256"]),
                                  (Path("runtime-jspi"), receipt["runtime_sha256"])):
            for name, expected in assets.items():
                member = Path(name)
                if member.is_absolute() or ".." in member.parts:
                    raise ValueError("Invalid export member")
                relative = directory / member
                verify(source / relative, expected)
                destination = build / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                copy2(source / relative, destination)
        for name in ("model-loading.js", "gpu-readback.js"):
            copy2(source / name, build / name)
        (build / "qwen-primary.json").write_text(json.dumps({
            "step": selected["step"], "adapterSha256": selected["adapter_sha256"],
            "externalDataSha256": receipt["external_data_sha256"]
        }), encoding="utf-8")
        archive = package / "PointWise-Qwen.zip"
        with ZipFile(archive, "w", compression=ZIP_STORED) as output:
            for path in sorted(build.rglob("*")):
                if path.is_file():
                    output.write(path, path.relative_to(build).as_posix())
        size = archive.stat().st_size
        if size >= 2_000_000_000:
            raise ValueError(f"Extension ZIP exceeds the package budget: {size} bytes")
        package.rename(args.output)
    print(f"{args.output / archive.name} ({size:,} bytes)")


if __name__ == "__main__":
    main()
