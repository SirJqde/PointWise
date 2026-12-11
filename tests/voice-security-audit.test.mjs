import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const VOICE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../extension/src/voice");

test("voice layer contains zero network, storage, or console transcript logging calls", () => {
  const files = fs.readdirSync(VOICE_DIR).filter((f) => /\.(ts|js|html)$/i.test(f));
  assert.ok(files.length > 0);

  for (const file of files) {
    const content = fs.readFileSync(path.join(VOICE_DIR, file), "utf8");
    assert.doesNotMatch(content, /\bfetch\s*\(/, `${file} must not call fetch()`);
    assert.doesNotMatch(content, /\bXMLHttpRequest\b/, `${file} must not use XMLHttpRequest`);
    assert.doesNotMatch(content, /\b(localStorage|sessionStorage|indexedDB)\b/, `${file} must not use browser storage`);
    assert.doesNotMatch(content, /\bchrome\.storage\b/, `${file} must not use chrome.storage`);
    assert.doesNotMatch(content, /\bconsole\.(log|info|debug|warn|error)\b/, `${file} must not log transcripts`);
    assert.doesNotMatch(content, /https?:\/\//i, `${file} must not contain remote URLs`);
  }
});
