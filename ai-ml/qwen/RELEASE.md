# Qwen production cutover

The [pretrained verification](browser/PRETRAIN-VERIFICATION.md) reached 2.49 GB peak incremental physical RAM in installed offline Chrome MV3. Fine-tuning is approved. Production cutover requires verification of the selected fine-tuned export through PointWise in Chrome MV3.

## Verify the candidate

1. Run the [Colab training and test cells](COLAB.md), then use the [adapter export procedure](export/README.md) with the checkpoint selected on validation. Retain the export manifest alongside the adapter and evaluations outside the extension.
2. Stage the fine-tuned Qwen build in isolation. Reuse the PointWise provider contract, offscreen lifecycle, prompt builders, output guard, bounded loader where compatible, and the existing tensor cleanup. The candidate has one local Qwen inference path and ships one copy of the browser runtime and q4f16 model. Model provisioning and LM Studio remain development-only.
3. Run all four tasks offline through the actual Chrome extension. Evaluate the agreed accuracy criteria on the held-out split, including missing-target uncertainty recall, wrong-target selection, and false uncertainty. Verify session reuse and recovery after the offscreen host restarts. Capture cold load, steady state, prefill, decode, and post-request cleanup on the same build. Confirm sampled incremental physical RAM stays within 3 GB, with 2.5 GB preferred. Record shared GPU allocation and commit independently of physical RAM.
4. Audit the actual upload ZIP with the export manifest used to stage it. Keep the ZIP SHA-256 with the Chrome and accuracy results so the verified bytes identify the release.

   ```powershell
   python ai-ml/qwen/export/audit_release.py path/to/PointWise.zip path/to/pointwise_export.json
   ```

   The audit measures the ZIP and unpacked sizes, checks the 2 GB upload limit, verifies model and tokenizer/configuration hashes, checks for a single runtime and graph, and flags known legacy inference paths and development assets.

## Retire Gemma after the candidate passes

Switch production to the verified Qwen path. Remove Gemma-specific engine and registry wiring, obsolete loaders and fallback paths, and dependencies that have no remaining caller. Preserve shared inference, safety, evaluation, and diagnostic infrastructure.

Archive Gemma datasets, adapters, provenance, and evaluation reports outside the production package. Verify the archive before deleting development caches, temporary profiles, or duplicate model files. Re-audit the final ZIP. If its shipped code or model bytes change after verification, rerun the affected accuracy and browser checks before release.
