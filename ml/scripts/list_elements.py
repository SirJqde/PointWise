#!/usr/bin/env python3
import json
import sys
from pathlib import Path

RAW_DIR = Path("ml/data/raw_snapshots")


def main():
    if not RAW_DIR.exists():
        print(f"Directory not found: {RAW_DIR}", file=sys.stderr)
        sys.exit(1)

    filter_name = sys.argv[1] if len(sys.argv) > 1 else None
    files = sorted(RAW_DIR.glob("*.json"))
    if filter_name:
        files = [f for f in files if filter_name in f.name]

    if not files:
        print("No snapshot JSON files found.")
        return

    for path in files:
        data = json.loads(path.read_text(encoding="utf-8"))
        title = (data.get("title") or "").strip()
        url = (data.get("url") or "").strip()
        elements = data.get("elements") or []
        print(f"\n=== {path.name} ({len(elements)} elements) | {title} | {url} ===")
        for idx, el in enumerate(elements):
            vis = "VIS" if el.get("inViewport") else "OFF"
            tag = el.get("tagName") or ""
            role = el.get("role") or ""
            itype = el.get("inputType") or "-"
            label = " ".join(str(el.get("label") or "").split())[:90]
            print(f"  [{idx:2d}] {vis} | {tag:<8} | {role:<10} | {itype:<8} | {label}")


if __name__ == "__main__":
    main()
