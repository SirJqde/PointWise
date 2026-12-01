#!/usr/bin/env python3
import json
import math
import random
import re
from pathlib import Path

RAW_DIR = Path("ml/data/raw_snapshots")
LABELS_PATH = Path("ml/data/pw_labels.json")
OUT_PATH = Path("ml/data/playwright_rows.jsonl")

NUM_HARD_NEGS = 7
NUM_RAND_NEGS = 5
SEED = 42

STOPWORDS = {
    "the", "a", "an", "to", "on", "in", "of", "for", "my", "me", "i",
    "click", "press", "select", "choose", "button", "link", "field", "box", "and", "or",
}
TOKEN_RE = re.compile(r"[a-z0-9]+")


def tokenize(text: str) -> set[str]:
    return {t for t in TOKEN_RE.findall((text or "").lower()) if t not in STOPWORDS}


def keyword_overlap(goal: str, label: str) -> float:
    g_toks = tokenize(goal)
    if not g_toks:
        return 0.0
    l_toks = tokenize(label)
    return len(g_toks & l_toks) / len(g_toks)


def parse_snapshot_element(el: dict, task_goal: str) -> dict:
    tag = (el.get("tagName") or "").lower()
    raw_role = (el.get("role") or "").lower()
    if raw_role == "a":
        role = "link"
    elif raw_role:
        role = raw_role
    elif tag == "button":
        role = "button"
    elif tag == "a":
        role = "link"
    else:
        role = ""

    input_type = (el.get("inputType") or "").lower()
    label = " ".join(str(el.get("label") or "").split())[:160]
    ctx = " ".join(str(el.get("context") or "").split())[:60]

    rect = el.get("rect") or {}
    w = float(rect.get("width") or 0.0)
    h = float(rect.get("height") or 0.0)
    area = max(0.0, w * h)

    in_viewport = 1 if el.get("inViewport") else 0
    disabled = 1 if el.get("disabled") else 0
    has_file_input = 1 if (el.get("hasFileInput") or (tag == "input" and input_type == "file")) else 0
    is_primary = 1 if (input_type == "submit" or role == "button" or tag == "button") else 0

    semantic_text = f"role={role} tag={tag} type={input_type} label={label}"
    if ctx:
        semantic_text += f" ctx={ctx}"

    return {
        "semantic_text": semantic_text,
        "label_text": label,
        "features": {
            "in_viewport": in_viewport,
            "disabled": disabled,
            "has_file_input": has_file_input,
            "is_primary_control": is_primary,
            "log_area": round(math.log1p(area), 4),
            "keyword_overlap": round(keyword_overlap(task_goal, label), 4),
        },
    }


def main():
    if not LABELS_PATH.exists():
        raise FileNotFoundError(f"Missing labels file: {LABELS_PATH}")

    labels = json.loads(LABELS_PATH.read_text(encoding="utf-8"))
    rng = random.Random(SEED)
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    groups_written = 0
    rows_written = 0

    with OUT_PATH.open("w", encoding="utf-8") as fout:
        for goal_idx, entry in enumerate(labels):
            snap_file = RAW_DIR / entry["snapshot_file"]
            if not snap_file.exists():
                print(f"[warn] Missing snapshot {snap_file}, skipping")
                continue

            task_goal = str(entry["task_goal"]).strip()
            target_idx = int(entry["target_index"])
            snap = json.loads(snap_file.read_text(encoding="utf-8"))
            elements = snap.get("elements") or []
            if not task_goal or target_idx < 0 or target_idx >= len(elements):
                print(f"[warn] Invalid target_index {target_idx} for {snap_file.name}, skipping")
                continue

            pos_parsed = parse_snapshot_element(elements[target_idx], task_goal)
            neg_parsed = [
                parse_snapshot_element(el, task_goal)
                for idx, el in enumerate(elements)
                if idx != target_idx
            ]
            if not neg_parsed:
                continue

            neg_parsed.sort(
                key=lambda x: (
                    x["features"]["keyword_overlap"],
                    x["features"]["in_viewport"],
                    x["features"]["is_primary_control"],
                ),
                reverse=True,
            )
            hard_negs = neg_parsed[:NUM_HARD_NEGS]
            remaining = neg_parsed[NUM_HARD_NEGS:]
            rand_negs = rng.sample(remaining, min(NUM_RAND_NEGS, len(remaining)))

            snapshot_id = f"pw_{snap_file.stem}_{goal_idx}"
            fout.write(json.dumps({
                "snapshot_id": snapshot_id,
                "source": "playwright",
                "task_goal": task_goal,
                "semantic_text": pos_parsed["semantic_text"],
                "features": pos_parsed["features"],
                "label": 1,
            }) + "\n")
            rows_written += 1

            for neg in hard_negs + rand_negs:
                fout.write(json.dumps({
                    "snapshot_id": snapshot_id,
                    "source": "playwright",
                    "task_goal": task_goal,
                    "semantic_text": neg["semantic_text"],
                    "features": neg["features"],
                    "label": 0,
                }) + "\n")
                rows_written += 1

            groups_written += 1

    print(f"Done! Built {groups_written} Playwright groups ({rows_written} rows) -> {OUT_PATH}")


if __name__ == "__main__":
    main()
