#!/usr/bin/env python3
import json
import math
from collections import defaultdict
from pathlib import Path
from sklearn.model_selection import GroupShuffleSplit

MIND2WEB_PATH = Path("ml/data/mind2web_rows.jsonl")
PLAYWRIGHT_PATH = Path("ml/data/playwright_rows.jsonl")
TRAIN_PATH = Path("ml/data/train.jsonl")
VAL_PATH = Path("ml/data/val.jsonl")

REQUIRED_FEATURES = {
    "in_viewport",
    "disabled",
    "has_file_input",
    "is_primary_control",
    "log_area",
    "keyword_overlap",
}


def load_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        return []
    rows = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def validate_and_group(rows: list[dict]) -> list[dict]:
    groups: dict[str, list[dict]] = defaultdict(list)
    for idx, row in enumerate(rows):
        sid = row.get("snapshot_id")
        goal = row.get("task_goal")
        sem = row.get("semantic_text")
        feats = row.get("features")
        lbl = row.get("label")

        assert isinstance(sid, str) and sid, f"Row {idx} missing snapshot_id"
        assert isinstance(goal, str) and goal.strip(), f"Row {idx} missing task_goal"
        assert isinstance(sem, str), f"Row {idx} missing semantic_text"
        assert isinstance(feats, dict) and REQUIRED_FEATURES.issubset(feats.keys()), (
            f"Row {idx} missing feature keys"
        )
        for k in REQUIRED_FEATURES:
            v = feats[k]
            assert isinstance(v, (int, float)) and not math.isnan(v) and not math.isinf(v), (
                f"Row {idx} invalid feature {k}={v}"
            )
        assert lbl in (0, 1), f"Row {idx} invalid label={lbl}"
        groups[sid].append(row)

    valid_rows: list[dict] = []
    dropped = 0
    for sid, group_rows in groups.items():
        pos_count = sum(1 for r in group_rows if r["label"] == 1)
        neg_count = sum(1 for r in group_rows if r["label"] == 0)
        if pos_count != 1 or neg_count < 1:
            dropped += 1
            continue
        valid_rows.extend(group_rows)

    if dropped:
        print(f"[warn] Dropped {dropped} invalid groups without 1 pos & >=1 neg")
    assert len(valid_rows) > 0, "No valid groups remaining after sanity checks!"
    return valid_rows


def main():
    m2w = load_jsonl(MIND2WEB_PATH)
    pw = load_jsonl(PLAYWRIGHT_PATH)
    if not pw:
        print(f"[warn] {PLAYWRIGHT_PATH} not found or empty; merging Mind2Web rows only.")

    all_rows = validate_and_group(m2w + pw)
    groups = [r["snapshot_id"] for r in all_rows]

    splitter = GroupShuffleSplit(n_splits=1, test_size=0.2, random_state=42)
    train_idx, val_idx = next(splitter.split(all_rows, [r["label"] for r in all_rows], groups))

    train_rows = [all_rows[i] for i in train_idx]
    val_rows = [all_rows[i] for i in val_idx]

    train_groups = {r["snapshot_id"] for r in train_rows}
    val_groups = {r["snapshot_id"] for r in val_rows}
    assert train_groups.isdisjoint(val_groups), "Group leakage detected between train and val!"

    TRAIN_PATH.parent.mkdir(parents=True, exist_ok=True)
    with TRAIN_PATH.open("w", encoding="utf-8") as f:
        for r in train_rows:
            f.write(json.dumps(r) + "\n")
    with VAL_PATH.open("w", encoding="utf-8") as f:
        for r in val_rows:
            f.write(json.dumps(r) + "\n")

    print(
        f"Merged Mind2Web ({len(m2w)} rows) + Playwright ({len(pw)} rows) -> "
        f"train: {len(train_rows)} rows ({len(train_groups)} groups), "
        f"val: {len(val_rows)} rows ({len(val_groups)} groups)"
    )


if __name__ == "__main__":
    main()
