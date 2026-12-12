# PointWise

Privacy-first guided cursor assistant for navigating Indian government websites without auto-clicking or auto-typing.

## Architecture Boundaries

- `extension/src/contracts/` — Stable connection contracts (`messages.js`, `model-interface.js`, `ui-interface.js`, `types.d.ts`)
- `extension/src/ui/` — Sample Side Panel UI (`bridge-client.js` is the single connection point for the UI team)
- `extension/src/model/` & `extension/src/offscreen/` — Reasoning layer with the browser SLM slot, Gemma 4 E4B through LM Studio, and Auto fallback
- `extension/src/core/`, `src/content/`, `src/background/`, `src/data/` — Curated/live official site verification, state machine & recovery memory, PII-safe DOM filtering, Shadow DOM highlighter, and passive interaction observer

## Commands

- Run tests: `npm test`
- Regenerate Word technical documentation (`docs/PointWise_Technical_Documentation.docx`): `npm run docs`

## Load in Chrome

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `extension/`.
3. Click the **PointWise** toolbar icon and open **Settings**. New installations use **Auto**. To run Gemma independently of the browser model, follow the [LM Studio setup and demo guide](docs/local-inference.md).
