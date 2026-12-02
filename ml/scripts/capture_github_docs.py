#!/usr/bin/env python3
"""
Fetches GitHub Docs pages and extracts interactive DOM elements into
ml/data/raw_snapshots/pw_XXX.json in the same schema as capture_snapshots.ts.
"""

import json
import re
import urllib.request
from pathlib import Path
from bs4 import BeautifulSoup

RAW_DIR = Path("ml/data/raw_snapshots")

GITHUB_DOCS_PAGES = [
    ("github_docs_home", "https://docs.github.com/en", "pw_019.json"),
    ("github_docs_get_started", "https://docs.github.com/en/get-started", "pw_020.json"),
    ("github_docs_pull_requests", "https://docs.github.com/en/pull-requests", "pw_021.json"),
    ("github_docs_actions", "https://docs.github.com/en/actions", "pw_022.json"),
    ("github_docs_repositories", "https://docs.github.com/en/repositories", "pw_023.json"),
]

HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
}


def extract_label(el) -> str:
    parts = [
        el.get("aria-label"),
        el.get("placeholder"),
        el.get("title"),
        el.get_text(" ", strip=True),
        el.get("name"),
        el.get("alt"),
    ]
    for p in parts:
        if p:
            cleaned = re.sub(r"\s+", " ", str(p)).strip()
            if cleaned:
                return cleaned[:120]
    return ""


def fetch_and_extract(source_name: str, url: str, filename: str) -> dict | None:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=20) as resp:
        html = resp.read().decode("utf-8", errors="replace")

    soup = BeautifulSoup(html, "html.parser")
    title = soup.title.get_text(" ", strip=True) if soup.title else source_name

    elements = []
    seen = set()
    y_cursor = 20

    for idx, el in enumerate(soup.select('a[href], button, input, select, textarea, [role="button"], [role="searchbox"]')):
        tag = el.name.lower()
        input_type = (el.get("type") or "").lower()
        if input_type in ("hidden", "password"):
            continue
        if el.has_attr("disabled") or el.get("aria-hidden") == "true":
            continue

        label = extract_label(el)
        if not label and tag not in ("input", "select", "textarea"):
            continue

        el_id = el.get("id")
        href = el.get("href")
        selector = f"#{el_id}" if el_id else (f'{tag}[href="{href}"]' if href else f"{tag}:nth-of-type({idx + 1})")
        if selector in seen:
            continue
        seen.add(selector)

        role = el.get("role") or ("link" if tag == "a" else tag)
        in_viewport = y_cursor < 800
        item = {
            "selector": selector,
            "role": role,
            "label": label or (el.get("placeholder") or el.get("name") or tag),
            "tagName": tag,
            "rect": {
                "x": 24,
                "y": y_cursor,
                "width": 220 if tag == "input" else min(280, max(60, len(label) * 8)),
                "height": 36 if tag in ("input", "button") else 24,
            },
            "visible": True,
            "inViewport": in_viewport,
            "disabled": False,
        }
        if tag == "input" and input_type:
            item["inputType"] = input_type
        elements.append(item)
        y_cursor += 32

        if len(elements) >= 100:
            break

    if len(elements) < 3:
        return None

    return {
        "id": filename.removesuffix(".json"),
        "source_name": source_name,
        "url": url,
        "title": title,
        "elements": elements,
    }


def main():
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    for source_name, url, filename in GITHUB_DOCS_PAGES:
        try:
            snap = fetch_and_extract(source_name, url, filename)
            if not snap:
                print(f"[warn] Too few elements for {url}")
                continue
            out_path = RAW_DIR / filename
            out_path.write_text(json.dumps(snap, indent=2) + "\n", encoding="utf-8")
            print(f"[captured] {filename} ({source_name}) - {len(snap['elements'])} elements")
        except Exception as err:
            print(f"[error] {url}: {err}")


if __name__ == "__main__":
    main()
