# PointWise training data

The checked-in SFT dataset has 400 training, 50 validation and 50 test records. Each JSONL line contains system, user and assistant messages. The assistant content is a single JSON object. See [manifest.json](manifest.json) for split membership, row metadata and export hashes, [statistics.json](statistics.json) for coverage and byte lengths, and [examples.json](examples.json) for seven complete conversations.

All scenarios and procedures are synthetic. The service and jurisdiction names supply context, and all scenario portals use the reserved .example domain. The generation catalog assigns distinct portal and service families to splits before any variants are generated. The held-out families share generic UI patterns with training. This tests transfer to unseen synthetic services with familiar UI patterns. The original 24 evaluation fixtures remain separate.

From the checkout root:

```powershell
node ai-ml/dataset/export.mjs --check
node --test ai-ml/tests/*.test.mjs
```

Use the same export command without --check when deliberately regenerating artifacts after a source change. Export validates all records before writing. It checks production schema, expected field semantics, DOM target and state, candidate IDs and relevance order, sensitive instructions, unique prompts and IDs, split ownership, byte limits and common private identifier patterns. The generator uses closed synthetic inputs and no personal records. Colab verifies tokenized lengths and exact assistant masking using the actual Gemma tokenizer before any training step.
