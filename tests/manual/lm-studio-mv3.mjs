import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { freemem, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { SYSTEM_INSTRUCTION } from "../../extension/src/model/prompts.js";

const [chrome, mode = "lm-studio"] = process.argv.slice(2);
const delayResponse = process.argv.includes("--slow-response");
const restartWorker = process.argv.includes("--restart-worker");
const heldout = process.argv.includes("--heldout");
const disableWebGpu = process.argv.includes("--no-webgpu");
const newPass = process.argv.includes("--new-pass");
const objective = newPass ? "Apply for a new BMTC student bus pass in Bengaluru" : "Renew my BMTC student bus pass in Bengaluru";
const primary = mode === "slm-local";
const build = process.argv.find(arg => arg.startsWith("--build="))?.slice("--build=".length);
const providerText = primary || (mode === "auto" && build && !disableWebGpu) ? "browser model" : "LM Studio";
if (!chrome || !["lm-studio", "auto", "slm-local"].includes(mode)) {
  throw new Error("Usage: node tests/manual/lm-studio-mv3.mjs <Chrome executable> [lm-studio|auto]");
}

const site = createServer((_, response) => {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.end('<!doctype html><title>Student Bus Pass Renewal</title><main><h1>BMTC Student Bus Pass Renewal</h1><button id="renew">Renew Student Bus Pass</button><button>Apply for a New Pass</button></main>');
});
await new Promise((resolve, reject) => site.listen(0, "127.0.0.1", resolve).on("error", reject));
const profile = await mkdtemp(join(tmpdir(), "pointwise-mv3-"));
const browser = spawn(chrome, [
  ...(!build ? ["--headless=new"] : []), ...(disableWebGpu ? ["--disable-gpu"] : []),
  "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
  "--disable-component-update", "--disable-sync", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", `--user-data-dir=${profile}`, "about:blank"
], { windowsHide: true, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });

const requests = new Map();
const workerVersions = new Map();
let pausedResponses = 0;
let memorySampler;
let baselineBytes;
let phase = "plan";
const peakBytes = {};
let nextId = 0;
let buffer = "";
browser.stdio[4].setEncoding("utf8").on("data", (chunk) => {
  buffer += chunk;
  const messages = buffer.split("\0");
  buffer = messages.pop();
  for (const message of messages) {
    const reply = JSON.parse(message);
    if (reply.method === "ServiceWorker.workerVersionUpdated") {
      for (const version of reply.params.versions) workerVersions.set(version.versionId, version);
    }
    if (reply.method === "Fetch.requestPaused") {
      const { requestId } = reply.params;
      const pause = pausedResponses++ === 0 ? 35000 : 0;
      wait(pause).then(() => cdp("Fetch.continueResponse", { requestId }, reply.sessionId)).catch(console.error);
    }
    requests.get(reply.id)?.(reply);
  }
});
browser.on("error", (error) => {
  for (const respond of requests.values()) respond({ error });
});
function cdp(method, params, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      requests.delete(id);
      reject(new Error(`Chrome did not answer ${method}`));
    }, method === "Runtime.evaluate" && params?.awaitPromise ? 65000 : 12000);
    requests.set(id, (reply) => {
      clearTimeout(timer);
      requests.delete(id);
      if (reply.error) reject(new Error(`${method}: ${reply.error.message}`));
      else resolve(reply.result);
    });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });
}

async function open(url, background = false) {
  const { targetId } = await cdp("Target.createTarget", { url, background });
  const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true });
  return { targetId, sessionId };
}

async function evaluate(target, expression, awaitPromise = false) {
  const reply = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise }, target.sessionId);
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
  return reply.result.value;
}

async function until(target, expression, limit = 145000, recovering = false) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    if (await evaluate(target, expression)) return;
    const error = await evaluate(target, 'document.querySelector("#pw-error-text")?.textContent');
    if (error && !recovering) throw new Error(error);
    await wait(250);
  }
  throw new Error(`Timed out waiting for ${expression}`);
}

try {
  const version = await cdp("Browser.getVersion");
  const { id } = await cdp("Extensions.loadUnpacked", {
    path: build || fileURLToPath(new URL("../../extension/", import.meta.url))
  });
  const page = await open(`http://127.0.0.1:${site.address().port}/`);
  const panelUrl = `chrome-extension://${id}/src/ui/panel.html`;
  let panel = await open(panelUrl, true);
  await cdp("Target.activateTarget", { targetId: page.targetId });
  await until(panel, 'document.querySelector("#pw-query-submit")?.disabled === false', 12000);
  await evaluate(panel, `(() => {
    document.querySelector("#pw-settings-btn").click();
    const provider = document.querySelector("#pw-provider-select");
    provider.value = ${JSON.stringify(mode)};
    provider.dispatchEvent(new Event("change"));
    document.querySelector("#pw-model-input").value = provider.value === "slm-local" ? "local-slm" : "gemma-4-e4b-it";
    document.querySelector("#pw-settings-save").click();
  })()`);
  await until(panel, 'document.querySelector("#pw-settings-drawer").classList.contains("hidden")', 12000);
  await evaluate(panel, 'document.querySelector("#tab-current").click()');
  await until(panel, 'document.querySelector("#tab-current")?.getAttribute("aria-selected") === "true"', 12000);
  baselineBytes = freemem();
  memorySampler = setInterval(() => {
    peakBytes[phase] = Math.max(peakBytes[phase] || 0, baselineBytes - freemem());
  }, 100);
  const start = performance.now();
  await evaluate(panel, `(() => {
    const query = document.querySelector("#pw-query-input");
    query.value = ${JSON.stringify(objective)};
    query.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#pw-query-submit").click();
  })()`);
  await until(panel, 'document.querySelector("#pw-busy-text")?.textContent.includes(' + JSON.stringify(providerText) + ')', 12000);
  const firstStatus = await evaluate(panel, 'document.querySelector("#pw-busy-text")?.textContent');
  // Close the UI while inference is in progress and reconnect to the same session.
  await cdp("Target.closeTarget", { targetId: panel.targetId });
  panel = await open(panelUrl, true);
  await until(panel, 'Boolean(document.querySelector("#pw-confirm-plan"))');
  const planMs = performance.now() - start;
  const planEndBytes = baselineBytes - freemem();
  phase = "guidance";
  const offscreen = (await cdp("Target.getTargets")).targetInfos.find((target) => target.url.endsWith("/src/offscreen/slm-host.html"));
  assert.ok(offscreen, "The installed extension should use the offscreen inference host");
  if (delayResponse) {
    const target = await cdp("Target.attachToTarget", { targetId: offscreen.targetId, flatten: true });
    await cdp("Fetch.enable", { patterns: [{ urlPattern: "http://127.0.0.1:1234/v1/chat/completions", requestStage: "Response" }] }, target.sessionId);
  }
  if (restartWorker) await cdp("ServiceWorker.enable", {}, panel.sessionId);
  const guidanceStart = performance.now();
  await evaluate(panel, 'document.querySelector("#pw-confirm-plan").click()');
  if (restartWorker) {
    await until(panel, 'document.querySelector("#pw-busy-text")?.textContent.includes("LM Studio")', 12000);
    const running = [...workerVersions.values()].find(({ scriptURL, runningStatus }) => (
      scriptURL.endsWith("/src/background/service-worker.js") && runningStatus === "running"
    ));
    assert.ok(running, "CDP should report the PointWise worker");
    await cdp("ServiceWorker.stopWorker", { versionId: running.versionId }, panel.sessionId);
    await until(panel, 'document.querySelector("#pw-error-text")?.textContent.includes("interrupted")', 12000, true);
    await until(panel, 'document.querySelector("#pw-error-retry-btn")?.disabled === false', 12000, true);
    await evaluate(panel, 'document.querySelector("#pw-error-retry-btn").click()');
    await until(panel, 'document.body.dataset.busy === "true" && !document.querySelector("#pw-error-text")?.textContent', 12000, true);
  }
  await until(panel, 'Boolean(document.querySelector(".pw-target-pill"))');
  const guidanceMs = performance.now() - guidanceStart;
  const targetLabel = await evaluate(panel, 'document.querySelector(".pw-target-pill")?.textContent');
  const correctTarget = (newPass ? /Apply for a New Pass/i : /Renew Student Bus Pass/i).test(targetLabel);
  assert.equal(await evaluate(page, 'Boolean(document.querySelector("#pointwise-overlay-root")?.shadowRoot?.querySelector("#pw-card"))'), true);
  const providerStatus = await evaluate(panel, 'document.querySelector("#pw-provider-status")?.textContent');
  if (disableWebGpu) assert.equal(providerStatus, "LM Studio connected.");
  assert.ok(primary ? providerStatus === "Primary model ready." :
    mode === "auto" ? ["LM Studio connected.", "Primary model ready."].includes(providerStatus) :
      providerStatus === "LM Studio connected.");
  if (delayResponse) assert.ok(pausedResponses > 0 && guidanceMs > 35000, "The real response must be delayed");
  console.log(JSON.stringify({ mode, chrome: version.product, firstStatus, planMs, guidanceMs, targetLabel,
    popupReopened: true, offscreen: true, delayResponse, restartWorker, providerStatus, correctTarget,
    physicalMemory: { baselineAvailableBytes: baselineBytes, planEndBytes, peakIncrementalBytes: peakBytes }
  }, null, 2));
  if (heldout && primary) {
    const { modelRequest } = await import("../../ai-ml/config/tasks.mjs");
    const { schemaErrors } = await import("../../ai-ml/evaluation/score.mjs");
    const target = await cdp("Target.attachToTarget", { targetId: offscreen.targetId, flatten: true });
    const root = new URL("../../ai-ml/qwen/data/", import.meta.url);
    const metadata = JSON.parse(await readFile(new URL("manifest.json", root), "utf8")).files["test.jsonl"].rows;
    const cases = (await readFile(new URL("test.jsonl", root), "utf8")).trim().split(/\r?\n/).map(JSON.parse);
    const wanted = ["assess_query", "rank_sites", "action_plan", "missing", "wrong-service", "otp", "recovery", "open"];
    for (const category of wanted) {
      const i = metadata.findIndex(({ task, kind }) => (task === "next_action" ? kind : task) === category);
      if (i < 0) continue;
      const { id, task } = metadata[i];
      const request = { task, system: SYSTEM_INSTRUCTION, prompt: cases[i].messages[1].content };
      const expected = JSON.parse(cases[i].messages[2].content);
      const started = performance.now();
      try {
        const raw = await evaluate(target, `import("./qwen-primary.js").then(module => module.inferQwen(${JSON.stringify(request)}))`, true);
        let value;
        try { value = JSON.parse(raw); } catch {}
        const schemaValid = Boolean(value) && schemaErrors(value, modelRequest(task, {}).schema).length === 0;
        console.log(JSON.stringify({ heldout: id, task, ms: Math.round(performance.now() - started),
          strictJson: Boolean(value), schemaValid, exactTarget: task === "next_action" ? value?.targetId === expected.targetId : undefined,
          exactStatus: task === "next_action" ? value?.status === expected.status : undefined, raw }));
      } catch (error) {
        console.log(JSON.stringify({ heldout: id, task, error: error.message }));
      }
    }
  }
  assert.ok(correctTarget, "The highlighted control must match the user's objective");
} catch (error) {
  if (build) {
    const offscreen = (await cdp("Target.getTargets")).targetInfos.find(target => target.url.endsWith("/src/offscreen/slm-host.html"));
    if (offscreen) {
      const target = await cdp("Target.attachToTarget", { targetId: offscreen.targetId, flatten: true });
      const status = await evaluate(target, `(async () => {
        const adapter = await navigator.gpu?.requestAdapter({powerPreference: 'high-performance'});
        return {gpu: Boolean(adapter), fp16: adapter?.features.has('shader-f16'), software: adapter?.info.isFallbackAdapter,
          jspi: typeof WebAssembly.Suspending, receipt: (await fetch(chrome.runtime.getURL('qwen-primary.json'))).ok};
      })()`, true);
      console.error(JSON.stringify({ qwenDiagnostics: status }));
      if (primary && status.gpu) {
        const request = { task: "assess_query", system: SYSTEM_INSTRUCTION, prompt: "Assess whether 'Renew my BMTC student pass in Bengaluru' identifies the service." };
        const diagnostic = await evaluate(target, `import("./qwen-primary.js").then(module => module.inferQwen(${JSON.stringify(request)}))
          .then(() => ({ direct: true }), failure => ({ code: failure.code, error: failure.message, stack: failure.stack }))`, true);
        console.error(JSON.stringify(diagnostic));
      }
    }
  }
  throw error;
} finally {
  clearInterval(memorySampler);
  await cdp("Browser.close").catch(() => { browser.kill(); });
  site.close();
}
