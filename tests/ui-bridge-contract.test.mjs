import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CORE_EVENTS, UI_ACTIONS } from "../extension/src/contracts/messages.js";
import { createUiBridge } from "../extension/src/ui/bridge-client.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("ui bridge correlates requests and broadcasts state updates", async () => {
  const listeners = [];
  const disconnectListeners = [];
  const sent = [];

  const mockPort = {
    onMessage: { addListener: (fn) => listeners.push(fn) },
    onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
    postMessage(msg) {
      sent.push(msg);
      queueMicrotask(() => {
        for (const fn of listeners) {
          fn({ id: msg.id, ok: true, data: { enabled: true, echo: msg.type } });
        }
      });
    }
  };

  const bridge = createUiBridge({ connect: () => mockPort });
  const receivedUpdates = [];
  bridge.subscribe((s) => receivedUpdates.push(s));

  const res = await bridge.submitQuery("bmtc bus pass");
  assert.equal(res.echo, UI_ACTIONS.SUBMIT_QUERY);
  assert.equal(sent[0].payload.query, "bmtc bus pass");

  for (const fn of listeners) {
    fn({ type: CORE_EVENTS.STATE_UPDATED, payload: { status: "guiding" } });
  }
  assert.equal(receivedUpdates[0].status, "guiding");
});

test("manifest.json references valid existing files", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "extension/manifest.json"), "utf8"));
  assert.equal(manifest.name, "PointWise");
  assert.equal(manifest.manifest_version, 3);
  const paths = [
    manifest.background.service_worker,
    manifest.side_panel.default_path,
    ...Object.values(manifest.icons),
    ...manifest.content_scripts.flatMap((c) => c.js)
  ];
  for (const rel of paths) {
    assert.ok(fs.existsSync(path.join(ROOT, "extension", rel)), `Missing file: ${rel}`);
  }
});
