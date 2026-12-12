# Local inference with Gemma 4 E4B

## Set up LM Studio

1. Install LM Studio and locate **Gemma 4 E4B Instruct** in its model catalog. Download a compatible GGUF manually if needed. The tested variant is `lmstudio-community` Q4_K_M, about 6.33 GB on disk. PointWise never downloads a model.
2. Load the model in LM Studio with a context of **4096 tokens** and one parallel request. In the Developer tab, start the server on **127.0.0.1**, port **1234**, with serving on the local network disabled. If the server requires authentication, create a token and enter it in PointWise Settings.
3. Discover the identifier exposed by your server. If you enable authentication, set `PW_LM_TOKEN` in the shell before running this check.

   ```powershell
   $lmHeaders = @{}
   if ($env:PW_LM_TOKEN) { $lmHeaders.Authorization = "Bearer $env:PW_LM_TOKEN" }
   (Invoke-RestMethod 'http://127.0.0.1:1234/v1/models' -Headers $lmHeaders).data | Select-Object id
   lms ps
   ```

   The model identifier used in the verification checkout was `gemma-4-e4b-it`. `/v1/models` can list models that are on disk and currently unloaded. Confirm the model is running in LM Studio or with `lms ps`.

   To reload the verified local model with the CLI, run `lms load gemma-4-e4b-it --context-length 4096 --parallel 1`. Use the name displayed by `lms ls` for other model installations. [LM Studio OpenAI-compatible API](https://lmstudio.ai/docs/developer/openai-compat)

## Enable a provider and demonstrate it

1. Open `chrome://extensions` in a current Chrome release. Turn on **Developer mode**, choose **Load unpacked**, and select the repository’s `extension` folder. If PointWise is already loaded, click **Reload** and refresh the page you want to guide.
2. Open the PointWise side panel and choose **Settings**.
   - **LM Studio (Gemma 4 E4B)** works with the extension source alone. Enter `http://127.0.0.1:1234/v1` and the exact model identifier. You can leave the identifier blank if exactly one eligible Gemma 4 E4B is available. Enter an API token only if your server requires one.
   - **Auto (Primary → LM Studio)** tries the registered browser SLM first and falls back to the configured Gemma when the browser provider cannot return valid guidance. A missing, timed-out, or failing browser runtime can enter a cooldown before another Primary attempt. This is the default for new installations.
   - **Primary (browser SLM)** uses the existing browser model registration. The production source checkout contains the registration point. It requires your installed browser model handler and assets. Existing explicitly saved Groq or Gemini settings remain selectable.
3. Open an official portal and select **Current Website**. For a portal that offers student bus pass renewal, submit “Renew my BMTC student bus pass in Bengaluru,” review the plan, then choose **Confirm & start**. PointWise highlights the next control. You perform the interaction yourself.
4. If the server stops or the request is interrupted, start LM Studio, check the loaded model and **Retry**. For an incorrect identifier or token, update Settings first. The offscreen document owns the HTTP request and can finish while the panel is closed. If Chrome restarts the background worker, reopen the panel to recover the saved task and retry interrupted guidance. [Chrome offscreen API](https://developer.chrome.com/docs/extensions/reference/api/offscreen)

`127.0.0.1` refers to the machine running Chrome. A remote application cannot reach the developer’s laptop through its own loopback address.

## Configuration and rollback

Settings are stored in Chrome extension storage. The API token is scoped to trusted extension contexts and excluded from UI snapshots. You can remove it via **LM Studio options → Clear saved LM Studio token**. The three local modes do not call a cloud inference service. Auto also leaves normal PointWise website verification and navigation active.

| Setting | Default |
| --- | --- |
| LM Studio base URL | `http://127.0.0.1:1234/v1`. Other ports on `127.0.0.1` are supported. |
| Gemma model identifier | Discover one eligible E4B model |
| Output tokens and loaded context | 512 and 4096, editable in Settings |
| Sampling | Temperature 0.1, top-p 0.9, Gemma reasoning disabled when supported |
| Time and concurrency | Four-second health check, 60-second LM Studio deadline, up to 105 seconds for Auto including browser initialization, one LM Studio request in flight |
| Resilience | One transient retry, one schema correction, 15-second cooldown after two failed requests |

Health and generation timeouts, transient retry count, and cooldown can be changed under **LM Studio options**. The extension clamps the context budget to the loaded model’s reported context when LM Studio exposes native metadata. If the input exceeds the budget, increase the model context and set the corresponding value in Settings. The adapter keeps the snapshot produced by the existing prompt builder.

Select **Primary** and save to turn off the LM Studio fallback. For a code rollback, revert the integration files below or load the previously working extension directory in Chrome. There are no new dependencies or migrations to the model, training data, or navigation contracts.

## Verification commands

Run from the repository root with Node.js and Chrome installed.

```powershell
npm.cmd test
node --test ai-ml/tests/*.test.mjs ai-ml/export/test-browser.mjs
node tests/manual/lm-studio-mv3.mjs 'C:/Program Files/Google/Chrome/Application/chrome.exe' lm-studio
node tests/manual/lm-studio-mv3.mjs 'C:/Program Files/Google/Chrome/Application/chrome.exe' auto
node tests/manual/lm-studio-mv3.mjs 'C:/Program Files/Google/Chrome/Application/chrome.exe' auto --slow-response
node tests/manual/lm-studio-mv3.mjs 'C:/Program Files/Google/Chrome/Application/chrome.exe' lm-studio --restart-worker
node tests/manual/lm-studio-heldout.mjs
```

The installed-extension probe uses a disposable Chrome profile and a loopback demo page. It drives the real panel, closes and reopens it during a request, and checks that the content highlighter reached the correct button. The held-out runner uses the existing local `ai-ml/data/test.jsonl` and scorer, and samples all four tasks by default. Add `--all` for all 50 examples or pass an unused JSON filename to retain raw attempts, normalized results, and timings. Use only synthetic inputs for these reports. The API test accepts `PW_MODEL`, `PW_LM_URL`, `PW_LM_TOKEN`, `PW_MAX_TOKENS`, and `PW_CONTEXT_TOKENS`.

LM Studio 0.4.31 and Chrome 158 completed the renewal demo in LM Studio-only and Auto modes. Auto completed a real guidance response in 48.3 seconds when Chrome DevTools added a 35-second response delay. After an explicit background-worker stop, LM Studio-only restored the task and highlighted the correct control after pressing **Retry**. The 10-case held-out sample had 10 schema-valid first responses, 10 validated final responses, and six exact navigation targets and statuses out of six. One navigation action needed the correction pass and one jurisdiction clarification missed the scorer’s expectation. Median response time was 11.9 seconds, with a maximum of 31.0 seconds. The fine-tuned browser checkpoint must be mounted before running a paired accuracy comparison.

## Integration files

| File | Purpose |
| --- | --- |
| `extension/manifest.json` | Loopback host access for the extension |
| `extension/src/model/model-registry.js`, `slm-adapter.js` | Register the local modes and share production task prompts and result normalization |
| `extension/src/model/offscreen-host.js`, `extension/src/offscreen/slm-host.js` | Share the offscreen host and dispatch trusted backend messages |
| `extension/src/model/lm-studio-adapter.js`, `lm-studio-config.js`, `lm-studio-transport.js` | Select the local provider, validate loopback configuration, and handle model discovery and inference |
| `extension/src/model/lm-studio-prompts.js`, `local-output.js` | Derive structured output from the production schemas, redact request text, and validate responses against the original task inputs |
| `extension/src/core/session-manager.js`, `storage.js`, `extension/src/background/service-worker.js` | Cancel obsolete requests, recover interrupted sessions, and authorize messages from the panel |
| `extension/src/contracts/ui-interface.js`, `extension/src/ui/panel.html`, `panel.js` | Add provider configuration and status to the existing settings drawer and error banner |
| `tests/lm-studio.test.mjs`, `tests/session-manager.test.mjs` | Cover provider faults, validation, and session concurrency |
| `tests/manual/lm-studio-mv3.mjs`, `tests/manual/lm-studio-heldout.mjs` | Verify installed Chrome behavior and score real Gemma responses |
| `README.md`, `docs/local-inference.md` | Setup, demonstration, and rollback instructions |
