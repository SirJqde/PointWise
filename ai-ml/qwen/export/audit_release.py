"""Audit a PointWise release ZIP against its separately retained Qwen export manifest."""
import argparse
from hashlib import file_digest
import json
from pathlib import Path, PurePosixPath
import re
from stat import S_ISLNK
from zipfile import BadZipFile, ZipFile


PACKAGE_LIMIT = 2_000_000_000
GRAPH = "onnx/model_q4f16.onnx"
MODEL_METADATA = {"config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json"}
RUNTIME = {"transformers.web.js", "ort.webgpu.mjs", "ort-wasm-simd-threaded.asyncify.mjs",
           "ort-wasm-simd-threaded.asyncify.wasm"}
JSPI_RUNTIME = {"transformers.web.js", "ort.jspi.mjs", "ort-wasm-simd-threaded.jspi.mjs",
                "ort-wasm-simd-threaded.jspi.wasm"}
CHUNK_PREFIX = GRAPH + "_data.chunks/"
ARCHIVED_DIRS = {"ai-ml", "baseline", "checkpoints", "dataset", "evaluation", "measurements", "node_modules",
                 "results", "tests", "trained", "training", "venv", "__pycache__"}
DEVELOPMENT_FILES = {"pointwise_export.json", "pointwise_metadata.json", "adapter_config.json", "train.json",
                     "test.json", "validation.json", "gemini-adapter.js", "probe.html", "probe.js",
                     "smoke.html", "smoke.js"}
ARTIFACT_EXTENSIONS = {".bin", ".ckpt", ".gguf", ".jsonl", ".log", ".npz", ".onnx", ".onnx_data", ".part",
                       ".partial", ".pt", ".pth", ".py", ".pyc", ".safetensors", ".tflite", ".tmp", ".zip"}
LEGACY_CODE = re.compile(
    r"\bgemma\b|\blm[ -]?studio\b|:1234(?:\b|/)|gemini-adapter|GeminiModelAdapter|generativelanguage\.googleapis\.com"
    r"|\bLanguageModel\s*\??\.\s*create\b",
    re.IGNORECASE,
)
SHA256 = re.compile(r"[0-9a-f]{64}")
OFFICIAL_ORIGIN = re.compile(r"https://(?:\*\.)?(?:[\w-]+\.)*(?:gov|nic|org)\.in")


def package_entries(archive):
    files, names = {}, set()
    for entry in archive.infolist():
        name = entry.filename.rstrip("/")
        parts = name.split("/")
        if any(part in ("", ".", "..") for part in parts) or "\\" in name or ":" in name:
            raise ValueError(f"Invalid archive path: {entry.filename}")
        if name.casefold() in names or S_ISLNK(entry.external_attr >> 16):
            raise ValueError(f"Duplicate or linked archive entry: {name}")
        names.add(name.casefold())
        if not entry.is_dir():
            files[PurePosixPath(name)] = entry
    return files


def export_assets(provenance):
    if provenance["training"]["model"] != "Qwen/Qwen2.5-1.5B-Instruct":
        raise ValueError("Expected a PointWise Qwen2.5-1.5B export")
    if not SHA256.fullmatch(provenance["training"]["adapter_sha256"]):
        raise ValueError("Export provenance must identify the merged adapter by SHA-256")
    assets = provenance["asset_sha256"]
    if not (MODEL_METADATA | {GRAPH}) <= assets.keys() or assets[GRAPH] != provenance["model_sha256"]:
        raise ValueError("Export provenance does not cover the graph and tokenizer/configuration assets")
    if provenance.get("format") == "qwen-js-pi-external-chunks-v1":
        count, chunk_bytes, total = [provenance[key] for key in ("chunks", "chunk_bytes", "external_data_bytes")]
        if (provenance["ort_web"] != "1.29.0" or provenance["transformers_js"] != "4.2.0"
                or type(count) is not int or type(total) is not int or not 0 < total < PACKAGE_LIMIT
                or chunk_bytes != 16 * 1024**2 or count != (total + chunk_bytes - 1) // chunk_bytes
                or not SHA256.fullmatch(provenance["external_data_sha256"])):
            raise ValueError("Invalid pinned JSPI or chunk layout")
        if set(assets) != MODEL_METADATA | {GRAPH, "graph-sizes.json"} | {
            CHUNK_PREFIX + str(index) for index in range(count)
        }:
            raise ValueError("Expected one optimized model graph, its metadata, and all numbered weight chunks")
        if set(provenance["runtime_sha256"]) != JSPI_RUNTIME or any(
            not SHA256.fullmatch(digest) for digest in provenance["runtime_sha256"].values()
        ):
            raise ValueError("Expected exact hashes for the pinned JSPI runtime")
    elif any(
        name not in MODEL_METADATA and not re.fullmatch(r"onnx/model_q4f16\.onnx(?:_data(?:_\d+)?)?", name)
        for name in assets
    ):
        raise ValueError("Unexpected model asset in export provenance")
    if any(not SHA256.fullmatch(digest) for digest in assets.values()):
        raise ValueError("Invalid model asset digest")
    return assets


def manifest_issues(manifest):
    if manifest.get("manifest_version") != 3:
        yield "Expected a Chrome MV3 manifest"
    csp = manifest.get("content_security_policy", {}).get("extension_pages", "")
    directives = {}
    for directive in csp.split(";"):
        tokens = directive.split()
        if tokens:
            directives.setdefault(tokens[0], set(tokens[1:]))
    script = directives.get("script-src", set())
    if script != {"'self'", "'wasm-unsafe-eval'"}:
        yield "Extension CSP must keep scripts and WebAssembly local"
    connections = directives.get("connect-src", set())
    if "'self'" not in connections or any(not OFFICIAL_ORIGIN.fullmatch(origin)
                                          for origin in connections - {"'self'"}):
        yield "Extension CSP must restrict connections to the extension and official portal origins"
    for key in ("host_permissions", "optional_host_permissions"):
        for allowed in manifest.get(key, []):
            if not OFFICIAL_ORIGIN.fullmatch(allowed.removesuffix("/*")):
                yield f"Unexpected inference or host permission in {key}: {allowed}"


def audit(zip_path, export_path):
    provenance = json.loads(export_path.read_text(encoding="utf-8"))
    assets = export_assets(provenance)
    jspi = provenance.get("format") == "qwen-js-pi-external-chunks-v1"
    runtime_names = JSPI_RUNTIME if jspi else RUNTIME
    with ZipFile(zip_path) as archive:
        files = package_entries(archive)
        upload_bytes = zip_path.stat().st_size
        unpacked_bytes = sum(entry.file_size for entry in files.values())
        issues = []
        if upload_bytes >= PACKAGE_LIMIT:
            issues.append("Extension upload ZIP must be below 2 GB")
        if PurePosixPath("manifest.json") in files:
            issues.extend(manifest_issues(json.loads(archive.read("manifest.json"))))
        else:
            issues.append("Missing root manifest.json")

        graphs = [path for path in files if path.as_posix().endswith("/" + GRAPH) or path.as_posix() == GRAPH]
        if len(graphs) != 1:
            issues.append("Expected exactly one model_q4f16.onnx graph")
        model_root = graphs[0].parent.parent if len(graphs) == 1 else None
        model_files = {model_root / name: digest for name, digest in assets.items()} if model_root is not None else {}
        runtime_files = [path for path in files if path.name in runtime_names]
        if len(runtime_files) != len(runtime_names) or {path.name for path in runtime_files} != runtime_names or len(
                {path.parent for path in runtime_files}) != 1:
            issues.append("Expected one colocated copy of the four required Transformers.js and ORT Web assets")

        for path in files:
            name = path.name.lower()
            if path in model_files:
                continue
            parts = [part.lower() for part in path.parts]
            inside_model = model_root not in (None, PurePosixPath(".")) and model_root in path.parents
            extra_runtime = path not in runtime_files and (
                name.startswith(("tokenizer", "ort.", "ort-", "transformers.")) or path.suffix.lower() == ".wasm"
            )
            if (inside_model or extra_runtime or name in DEVELOPMENT_FILES
                    or set(parts[:-1]) & ARCHIVED_DIRS
                    or any(part.startswith((".", "gemma", "lm-studio")) for part in parts)
                    or path.suffix.lower() in ARTIFACT_EXTENSIONS):
                issues.append(f"Unexpected release asset: {path}")
                continue
            if path.suffix.lower() in {".js", ".mjs", ".html"} and path not in runtime_files:
                if LEGACY_CODE.search(archive.read(files[path]).decode("utf-8-sig")):
                    issues.append(f"Obsolete or alternate inference code: {path}")

        for path, expected in model_files.items():
            entry = files.get(path)
            if entry is None:
                issues.append(f"Missing exported asset: {path}")
            else:
                with archive.open(entry) as stream:
                    if file_digest(stream, "sha256").hexdigest() != expected:
                        issues.append(f"Export SHA-256 mismatch: {path}")

        if jspi:
            for path in runtime_files:
                with archive.open(files[path]) as stream:
                    if file_digest(stream, "sha256").hexdigest() != provenance["runtime_sha256"][path.name]:
                        issues.append(f"JSPI runtime SHA-256 mismatch: {path}")
            if model_root is not None:
                for index in range(provenance["chunks"]):
                    path = model_root / (CHUNK_PREFIX + str(index))
                    expected = min(provenance["chunk_bytes"],
                                   provenance["external_data_bytes"] - index * provenance["chunk_bytes"])
                    if path in files and files[path].file_size != expected:
                        issues.append(f"Invalid JSPI weight chunk size: {path}")

        return {"archive_bytes": upload_bytes, "unpacked_bytes": unpacked_bytes,
                "model_bytes": sum(files[path].file_size for path in model_files if path in files),
                "runtime_bytes": sum(files[path].file_size for path in runtime_files),
                "model_sha256": provenance["model_sha256"], "issues": issues}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path, help="Upload ZIP for the actual candidate extension")
    parser.add_argument("export_manifest", type=Path, help="pointwise_export.json kept outside the extension")
    args = parser.parse_args()
    try:
        report = audit(args.zip, args.export_manifest)
    except (BadZipFile, KeyError, OSError, TypeError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    if not report["issues"]:
        with args.zip.open("rb") as file:
            report["archive_sha256"] = file_digest(file, "sha256").hexdigest()
    print(json.dumps(report, indent=2))
    raise SystemExit(bool(report["issues"]))


if __name__ == "__main__":
    main()
