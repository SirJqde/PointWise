#!/usr/bin/env python3
import argparse
import json
import math
import re
from collections import defaultdict
from pathlib import Path
from lightgbm import LGBMClassifier, LGBMRanker
import numpy as np
from sentence_transformers import SentenceTransformer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.preprocessing import StandardScaler

TRAIN_PATH = Path("ml/data/train.jsonl")
VAL_PATH = Path("ml/data/val.jsonl")
ARTIFACT_PATH = Path("ml/artifacts/ranker_weights.json")
EXT_WEIGHTS_PATH = Path("lib/ranker_weights.json")

MODEL_PRESETS = {
    "minilm": {
        "st_model": "sentence-transformers/all-MiniLM-L6-v2",
        "onnx_model": "Xenova/all-MiniLM-L6-v2",
        "query_prefix": "",
        "passage_prefix": "",
        "pooling": "mean",
    },
    "e5": {
        "st_model": "intfloat/multilingual-e5-small",
        "onnx_model": "Xenova/multilingual-e5-small",
        "query_prefix": "query: ",
        "passage_prefix": "passage: ",
        "pooling": "mean",
    },
    "bge": {
        "st_model": "BAAI/bge-small-en-v1.5",
        "onnx_model": "Xenova/bge-small-en-v1.5",
        "query_prefix": "Represent this sentence for searching relevant passages: ",
        "passage_prefix": "",
        "pooling": "cls",
    },
}

FEATURE_NAMES = [
    "cosine_sim",
    "in_viewport",
    "disabled",
    "has_file_input",
    "is_primary_control",
    "log_area",
    "keyword_overlap",
    "cos_diff_max",
    "cos_zscore",
    "keyword_precision",
    "cos_rank_norm",
    "exact_phrase_match",
    "is_input",
    "is_link",
    "is_select",
    "label_len_log",
]

CROSS_ENCODER_ID = "Xenova/ms-marco-MiniLM-L-6-v2"

STOPWORDS = {
    "the", "a", "an", "to", "on", "in", "of", "for", "my", "me", "i",
    "click", "press", "select", "choose", "button", "link", "field", "box", "and", "or",
}
TOKEN_RE = re.compile(r"[a-z0-9]+")


def tokenize_list(text: str) -> list[str]:
    return [t for t in TOKEN_RE.findall((text or "").lower()) if t not in STOPWORDS]


def tokenize(text: str) -> set[str]:
    return set(tokenize_list(text))


def extract_semantic_parts(semantic_text: str) -> tuple[str, str, str, str]:
    tag = ""
    role = ""
    input_type = ""
    label = semantic_text
    if "label=" in semantic_text:
        prefix_part, label_part = semantic_text.split("label=", 1)
        label = label_part.split(" ctx=", 1)[0]
        for tok in prefix_part.split():
            if tok.startswith("role="):
                role = tok[5:]
            elif tok.startswith("tag="):
                tag = tok[4:]
            elif tok.startswith("type="):
                input_type = tok[5:]
    return tag, role, input_type, label


def keyword_precision(goal: str, label: str) -> float:
    l_toks = tokenize(label)
    if not l_toks:
        return 0.0
    g_toks = tokenize(goal)
    return len(g_toks & l_toks) / len(l_toks)


def exact_phrase_match(goal: str, label: str) -> float:
    g_words = tokenize_list(goal)
    l_words = tokenize_list(label)
    if not g_words or not l_words:
        return 0.0
    g_str = " ".join(g_words)
    l_str = " ".join(l_words)
    if (len(l_str) >= 3 and l_str in g_str) or (len(g_str) >= 3 and g_str in l_str):
        return 1.0
    return 0.0


def load_jsonl(path: Path) -> list[dict]:
    rows = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def build_feature_matrix(
    rows: list[dict],
    encoder: SentenceTransformer,
    query_prefix: str,
    passage_prefix: str,
) -> tuple[np.ndarray, np.ndarray, list[int]]:
    # Group rows contiguously by snapshot_id (required by LGBMRanker & page-relative stats)
    grouped: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        grouped[r["snapshot_id"]].append(r)

    ordered_rows: list[dict] = []
    group_sizes: list[int] = []
    for sid in grouped:
        g_rows = grouped[sid]
        ordered_rows.extend(g_rows)
        group_sizes.append(len(g_rows))

    unique_queries = sorted({query_prefix + r["task_goal"] for r in ordered_rows})
    unique_passages = sorted({passage_prefix + r["semantic_text"] for r in ordered_rows})

    print(f"Encoding {len(unique_queries)} unique goals and {len(unique_passages)} unique elements...")
    q_vecs = encoder.encode(unique_queries, batch_size=64, normalize_embeddings=True, show_progress_bar=False)
    p_vecs = encoder.encode(unique_passages, batch_size=64, normalize_embeddings=True, show_progress_bar=False)

    q_map = dict(zip(unique_queries, q_vecs))
    p_map = dict(zip(unique_passages, p_vecs))

    X = np.zeros((len(ordered_rows), len(FEATURE_NAMES)), dtype=np.float64)
    y = np.zeros(len(ordered_rows), dtype=np.int64)

    row_cosines = np.zeros(len(ordered_rows), dtype=np.float64)
    for i, r in enumerate(ordered_rows):
        qv = q_map[query_prefix + r["task_goal"]]
        pv = p_map[passage_prefix + r["semantic_text"]]
        row_cosines[i] = float(np.dot(qv, pv))

    offset = 0
    for g_size in group_sizes:
        g_cos = row_cosines[offset : offset + g_size]
        max_cos = float(np.max(g_cos))
        mean_cos = float(np.mean(g_cos))
        std_cos = max(float(np.std(g_cos)), 1e-4)
        for j in range(g_size):
            idx = offset + j
            r = ordered_rows[idx]
            cos = float(row_cosines[idx])
            f = r["features"]
            tag, role, input_type, label = extract_semantic_parts(r["semantic_text"])
            higher_count = int(np.sum(g_cos > cos))
            cos_rank_norm = 1.0 - (higher_count / max(1, g_size - 1)) if g_size > 1 else 1.0
            is_input = 1.0 if ((tag == "input" and input_type not in ("submit", "button", "reset", "image")) or tag == "textarea") else 0.0
            is_link = 1.0 if (tag == "a" or role == "link") else 0.0
            is_select = 1.0 if (tag == "select" or role == "combobox") else 0.0

            X[idx, 0] = cos
            X[idx, 1] = float(f["in_viewport"])
            X[idx, 2] = float(f["disabled"])
            X[idx, 3] = float(f["has_file_input"])
            X[idx, 4] = float(f["is_primary_control"])
            X[idx, 5] = float(f["log_area"])
            X[idx, 6] = float(f["keyword_overlap"])
            X[idx, 7] = cos - max_cos
            X[idx, 8] = (cos - mean_cos) / std_cos
            X[idx, 9] = keyword_precision(r["task_goal"], label)
            X[idx, 10] = cos_rank_norm
            X[idx, 11] = exact_phrase_match(r["task_goal"], label)
            X[idx, 12] = is_input
            X[idx, 13] = is_link
            X[idx, 14] = is_select
            X[idx, 15] = math.log1p(len(label))
            y[idx] = int(r["label"])
        offset += g_size

    rows[:] = ordered_rows
    return X, y, group_sizes


def serialize_lgb_node(node: dict):
    if "leaf_value" in node:
        return round(float(node["leaf_value"]), 6)
    return [
        int(node["split_feature"]),
        round(float(node["threshold"]), 6),
        serialize_lgb_node(node["left_child"]),
        serialize_lgb_node(node["right_child"]),
    ]


def eval_serialized_tree(node, row: np.ndarray) -> float:
    curr = node
    while isinstance(curr, list):
        feat_idx, threshold, left, right = curr
        curr = left if float(row[feat_idx]) <= float(threshold) else right
    return float(curr)


def eval_serialized_lgb_probs(trees: list, X: np.ndarray, intercept: float = 0.0) -> np.ndarray:
    probs = np.zeros(len(X), dtype=np.float64)
    for i, row in enumerate(X):
        z = intercept + sum(eval_serialized_tree(tree, row) for tree in trees)
        z = max(-30.0, min(30.0, z))
        probs[i] = 1.0 / (1.0 + math.exp(-z))
    return probs


def evaluate_ranking(rows: list[dict], probs: np.ndarray, prefix: str | None = None) -> dict[str, float]:
    by_group: dict[str, list[tuple[float, int]]] = defaultdict(list)
    for row, prob in zip(rows, probs):
        sid = row["snapshot_id"]
        if prefix and not sid.startswith(prefix):
            continue
        by_group[sid].append((float(prob), int(row["label"])))

    top1 = 0
    top3 = 0
    rr_sum = 0.0
    total = 0

    for items in by_group.values():
        items.sort(key=lambda x: x[0], reverse=True)
        rank = next((idx + 1 for idx, (_, lbl) in enumerate(items) if lbl == 1), None)
        if rank is None:
            continue
        total += 1
        if rank == 1:
            top1 += 1
        if rank <= 3:
            top3 += 1
        rr_sum += 1.0 / rank

    return {
        "val_groups": total,
        "top1": round(top1 / max(1, total), 4),
        "top3": round(top3 / max(1, total), 4),
        "mrr": round(rr_sum / max(1, total), 4),
    }


def main():
    parser = argparse.ArgumentParser(description="Train PointWise element ranker")
    parser.add_argument("--model", choices=list(MODEL_PRESETS.keys()), default="bge")
    parser.add_argument(
        "--ranker",
        choices=["lambdarank", "lightgbm", "linear"],
        default="lambdarank",
    )
    args = parser.parse_args()

    preset = MODEL_PRESETS[args.model]
    train_rows = load_jsonl(TRAIN_PATH)
    val_rows = load_jsonl(VAL_PATH)

    print(f"Loading SentenceTransformer: {preset['st_model']} (pooling={preset['pooling']})")
    try:
        encoder = SentenceTransformer(preset["st_model"], device="cpu", local_files_only=True)
    except Exception:
        encoder = SentenceTransformer(preset["st_model"], device="cpu")

    X_train, y_train, train_groups = build_feature_matrix(
        train_rows, encoder, preset["query_prefix"], preset["passage_prefix"]
    )
    X_val, y_val, _ = build_feature_matrix(
        val_rows, encoder, preset["query_prefix"], preset["passage_prefix"]
    )

    intercept = 0.0
    if args.ranker == "lambdarank":
        sample_weights = np.array(
            [5.0 if r.get("source") == "playwright" else 1.0 for r in train_rows],
            dtype=np.float64,
        )
        clf = LGBMRanker(
            objective="lambdarank",
            n_estimators=220,
            learning_rate=0.04,
            num_leaves=15,
            max_depth=4,
            min_child_samples=40,
            subsample=0.8,
            subsample_freq=1,
            colsample_bytree=0.9,
            random_state=42,
            n_jobs=4,
            verbose=-1,
        )
        clf.fit(X_train, y_train, group=train_groups, sample_weight=sample_weights)
        raw_val = clf.predict(X_val)
        pos_med = float(np.median(raw_val[y_val == 1])) if np.any(y_val == 1) else 0.0
        neg_med = float(np.median(raw_val[y_val == 0])) if np.any(y_val == 0) else 0.0
        intercept = round(-0.5 * (pos_med + neg_med), 6)
        shifted = np.clip(raw_val + intercept, -30.0, 30.0)
        val_probs = 1.0 / (1.0 + np.exp(-shifted))
        dump = clf.booster_.dump_model()
        trees = [serialize_lgb_node(t["tree_structure"]) for t in dump["tree_info"]]
        parity_probs = eval_serialized_lgb_probs(trees, X_val[: min(200, len(X_val))], intercept)
        max_parity_diff = float(np.max(np.abs(parity_probs - val_probs[: len(parity_probs)])))
        print(f"LGBMRanker JSON tree parity max diff (val sample): {max_parity_diff:.6f} (intercept={intercept})")
    elif args.ranker == "lightgbm":
        clf = LGBMClassifier(
            objective="binary",
            n_estimators=150,
            learning_rate=0.05,
            num_leaves=15,
            max_depth=4,
            min_child_samples=40,
            subsample=0.8,
            subsample_freq=1,
            colsample_bytree=0.9,
            class_weight="balanced",
            random_state=42,
            n_jobs=-1,
            verbose=-1,
        )
        clf.fit(X_train, y_train)
        val_probs = clf.predict_proba(X_val)[:, 1]
        dump = clf.booster_.dump_model()
        trees = [serialize_lgb_node(t["tree_structure"]) for t in dump["tree_info"]]
        parity_probs = eval_serialized_lgb_probs(trees, X_val[: min(200, len(X_val))], 0.0)
        max_parity_diff = float(np.max(np.abs(parity_probs - val_probs[: len(parity_probs)])))
        print(f"LightGBM JSON tree parity max diff (val sample): {max_parity_diff:.6f}")
    else:
        scaler = StandardScaler()
        X_train_scaled = scaler.fit_transform(X_train)
        X_val_scaled = scaler.transform(X_val)

        clf = LogisticRegression(C=0.75, class_weight="balanced", max_iter=1000, random_state=42)
        clf.fit(X_train_scaled, y_train)
        val_probs = clf.predict_proba(X_val_scaled)[:, 1]

    auc = round(float(roc_auc_score(y_val, val_probs)), 4)
    metrics = evaluate_ranking(val_rows, val_probs)
    metrics["roc_auc"] = auc

    print(
        f"\nValidation Results ({metrics['val_groups']} pages):\n"
        f"  Top-1 Acc : {metrics['top1']:.2%}\n"
        f"  Top-3 Acc : {metrics['top3']:.2%}\n"
        f"  MRR       : {metrics['mrr']:.4f}\n"
        f"  ROC-AUC   : {auc:.4f}"
    )

    pw_metrics = evaluate_ranking(val_rows, val_probs, prefix="pw_")
    if pw_metrics["val_groups"] > 0:
        print(
            f"\nPlaywright Subset ({pw_metrics['val_groups']} pages):\n"
            f"  Top-1 Acc : {pw_metrics['top1']:.2%}\n"
            f"  Top-3 Acc : {pw_metrics['top3']:.2%}\n"
            f"  MRR       : {pw_metrics['mrr']:.4f}"
        )

    is_lgb = args.ranker in ("lambdarank", "lightgbm")
    payload = {
        "model_id": preset["onnx_model"],
        "dtype": "q8",
        "pooling": preset["pooling"],
        "model_type": "lightgbm" if is_lgb else "linear",
        "ranker_objective": args.ranker,
        "cross_encoder_id": CROSS_ENCODER_ID,
        "cross_encoder_top_k": 8,
        "cross_encoder_alpha": 0.45,
        "query_prefix": preset["query_prefix"],
        "passage_prefix": preset["passage_prefix"],
        "feature_names": FEATURE_NAMES,
        "metrics": metrics,
    }
    if is_lgb:
        payload["intercept"] = intercept
        payload["trees"] = trees
    else:
        payload["scaler_mean"] = [round(float(v), 6) for v in scaler.mean_]
        payload["scaler_scale"] = [round(float(v), 6) for v in scaler.scale_]
        payload["coef"] = [round(float(v), 6) for v in clf.coef_[0]]
        payload["intercept"] = round(float(clf.intercept_[0]), 6)

    for out_path in (ARTIFACT_PATH, EXT_WEIGHTS_PATH):
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
        size_kb = out_path.stat().st_size / 1024
        print(f"Exported ranker weights -> {out_path} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
