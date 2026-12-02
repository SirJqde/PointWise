#!/usr/bin/env python3
import json
import math
import random
import re
from pathlib import Path
from huggingface_hub import hf_hub_download
from tqdm import tqdm

SHARDS = ["data/train/train_0.json", "data/train/train_1.json", "data/train/train_2.json", "data/train/train_3.json", "data/train/train_4.json", "data/train/train_5.json", "data/train/train_6.json", "data/train/train_7.json", "data/train/train_8.json", "data/train/train_9.json", "data/train/train_10.json"]
MAX_STEPS = 10000
NUM_HARD_NEGS = 7
NUM_RAND_NEGS = 5
SEED = 42
OUT_PATH = Path("ml/data/mind2web_rows.jsonl")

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


def parse_candidate(cand: dict, task_goal: str, fallback_label: str = "") -> dict:
    if isinstance(cand, str):
        try:
            cand = json.loads(cand)
        except json.JSONDecodeError:
            cand = {}

    attrs = cand.get("attributes", "{}")
    if isinstance(attrs, str):
        try:
            attrs = json.loads(attrs)
        except json.JSONDecodeError:
            attrs = {}
    elif not isinstance(attrs, dict):
        attrs = {}

    tag = (cand.get("tag") or attrs.get("tag") or "").lower()
    role = (
        attrs.get("role")
        or ("button" if tag == "button" else "link" if tag == "a" else "")
    ).lower()
    input_type = (attrs.get("type") or "").lower()

    label = (
        attrs.get("aria-label")
        or attrs.get("placeholder")
        or attrs.get("title")
        or attrs.get("alt")
        or attrs.get("value")
        or attrs.get("name")
        or cand.get("text")
        or attrs.get("id")
        or fallback_label
        or ""
    )
    label = " ".join(str(label).split())[:160]

    bbox = attrs.get("bounding_box_rect", "")
    w, h, y = 0.0, 0.0, 0.0
    if isinstance(bbox, str):
        parts = bbox.split(",")
        if len(parts) == 4:
            try:
                _, y, w, h = [float(v) for v in parts]
            except ValueError:
                pass
    area = max(0.0, w * h)

    in_viewport = 1 if (area > 0 and 0 <= y <= 1080) else 0
    disabled = 1 if (
        ("disabled" in attrs and str(attrs.get("disabled")).lower() not in ("false", "0"))
        or str(attrs.get("aria-disabled", "")).lower() == "true"
    ) else 0
    has_file_input = 1 if (tag == "input" and input_type == "file") else 0

    cls_str = str(attrs.get("class") or "").lower()
    is_primary = 1 if (
        input_type == "submit"
        or role == "button"
        or tag == "button"
        or any(k in cls_str for k in ("primary", "cta", "submit"))
    ) else 0

    return {
        "semantic_text": f"role={role} tag={tag} type={input_type} label={label}",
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
    rng = random.Random(SEED)
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    steps_kept = 0
    rows_written = 0

    with OUT_PATH.open("w", encoding="utf-8") as fout:
        pbar = tqdm(total=MAX_STEPS, desc="Extracting Mind2Web steps")

        for shard in SHARDS:
            if steps_kept >= MAX_STEPS:
                break
            print(f"\nDownloading {shard}...")
            local_path = hf_hub_download(
                repo_id="osunlp/Mind2Web",
                filename=shard,
                repo_type="dataset",
            )
            tasks = json.loads(Path(local_path).read_text(encoding="utf-8"))

            for task in tasks:
                if steps_kept >= MAX_STEPS:
                    break
                task_goal = (task.get("confirmed_task") or "").strip()
                ann_id = task.get("annotation_id", "task")
                actions = task.get("actions") or []
                action_reprs = task.get("action_reprs") or []

                for step_i, act in enumerate(actions):
                    if steps_kept >= MAX_STEPS:
                        break
                    pos_list = act.get("pos_candidates") or []
                    neg_list = act.get("neg_candidates") or []
                    if not task_goal or not pos_list or not neg_list:
                        continue

                    fallback = ""
                    if step_i < len(action_reprs):
                        fallback = action_reprs[step_i].split("->")[0].strip()

                    pos_parsed = parse_candidate(pos_list[0], task_goal, fallback_label=fallback)
                    if not pos_parsed["label_text"]:
                        continue

                    neg_parsed = []
                    for nc in neg_list[:150]:
                        p = parse_candidate(nc, task_goal)
                        if p["label_text"] or p["features"]["log_area"] > 0:
                            neg_parsed.append(p)
                    if len(neg_parsed) < 5:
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

                    snapshot_id = f"m2w_{ann_id}_{act.get('action_uid', step_i)}"
                    fout.write(json.dumps({
                        "snapshot_id": snapshot_id,
                        "source": "mind2web",
                        "task_goal": task_goal,
                        "semantic_text": pos_parsed["semantic_text"],
                        "features": pos_parsed["features"],
                        "label": 1,
                    }) + "\n")
                    rows_written += 1

                    for neg in hard_negs + rand_negs:
                        fout.write(json.dumps({
                            "snapshot_id": snapshot_id,
                            "source": "mind2web",
                            "task_goal": task_goal,
                            "semantic_text": neg["semantic_text"],
                            "features": neg["features"],
                            "label": 0,
                        }) + "\n")
                        rows_written += 1

                    steps_kept += 1
                    pbar.update(1)

        pbar.close()

    print(f"\nDone! Kept {steps_kept} steps ({rows_written} rows) -> {OUT_PATH}")


if __name__ == "__main__":
    main()
