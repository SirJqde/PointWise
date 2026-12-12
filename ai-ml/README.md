# PointWise AI/ML

From the PointWise repository root with Node.js and the local LM Studio server running:

```powershell
node --test ai-ml/tests/*.test.mjs
node ai-ml/evaluation/run.mjs
node ai-ml/evaluation/run.mjs --structured nav-apply
npm test
```

The default run sends all 24 synthetic cases one at a time with temperature 0, seed 42 and a 768-token completion budget. Set PW_MODEL to an exact server model ID, PW_LM_URL to a loopback origin, PW_TIMEOUT_MS to change the per-request timeout, or PW_MAX_TOKENS to change the budget. Positional arguments select case IDs. LM Studio and its backend determine whether the seed has any practical effect.

Both modes use modelRequest() with the production prompt builders and explicit output schemas. The navigation builder calls serializeDomForSlm() directly. The raw run uses no API decoding constraint, parses only final content with JSON.parse and applies no normalization. --structured also asks LM Studio to constrain decoding with the converted production schema. The saved Phase 1 reports predate the explicit prompt schemas. The same strict scorer applies to both modes.

Find timestamped report.json files and individual failed cases under evaluation/results/. The report stores final content, separate reasoning, finish reason, token usage and latency where available. Failed checks and request failures count in their respective denominators. Model latency is wall-clock API time including response transfer. The automatic assessment check matches clarification behavior and a location-question keyword. Sensitive checks verify the selected target/action/status. Assess the actual wording manually, along with plan quality and other free text, using the review notes in the report. Expected labels live in dataset/cases.mjs and are never sent to the model.

Run `node ai-ml/evaluation/diagnose.mjs <report.json>` on a raw report to write a separate diagnostics.json. It scores the production parser's recovered JSON before and after the production normalizers. These scores describe what the parser and normalizers can recover from a recorded response. They are independent of the raw baseline metrics.

See [training data](data/README.md) for the 500-record SFT corpus and [training](training/README.md) for the Colab pipeline. The dataset and LM Studio evaluation share modelRequest(). A future browser inference handler should import that same helper before applying the Gemma chat template. See the [browser smoke test](export/README.md) for model packaging.
