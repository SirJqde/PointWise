import { OFFSCREEN_SLM_MESSAGE } from "../model/slm-adapter.js";
import { processLmStudioInference } from "../model/lm-studio-adapter.js";
import { LM_STUDIO_CANCEL, LM_STUDIO_MESSAGE, LocalInferenceError, validateHostConfig } from "../model/lm-studio-config.js";
import { LM_SCHEMAS } from "../model/lm-studio-prompts.js";
import { LmStudioTransport } from "../model/lm-studio-transport.js";
import { inferQwen } from "./qwen-primary.js";

let customLocalInferenceHandler = inferQwen;
let lmStudio;
let lmConfigKey;
let activeRequest;
let primaryBusy = false;
const requestIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function registerLocalSlmHandler(handlerFn) {
  customLocalInferenceHandler = handlerFn;
}

async function handleLmStudioInference(payload) {
  const { requestId, workerInstanceId, task, context, prompt, deadline } = payload || {};
  if (!requestIdPattern.test(requestId ?? "") || !requestIdPattern.test(workerInstanceId ?? "") ||
      !Object.hasOwn(LM_SCHEMAS, task) ||
      !context || (task === "next_action" && (!Array.isArray(context.elements) || context.elements.length > 75)) ||
      (task === "rank_sites" && !Array.isArray(context.ids)) || typeof prompt !== "string" ||
      prompt.length > 256 * 1024 || !Number.isFinite(deadline)) {
    throw new LocalInferenceError("REQUEST", "PointWise supplied an invalid inference request.");
  }
  if (activeRequest && activeRequest.workerInstanceId !== workerInstanceId) activeRequest.controller.abort();
  if (activeRequest?.controller.signal.aborted) await activeRequest.done.catch(() => {});
  if (activeRequest) {
    throw new LocalInferenceError("BUSY", "Local AI is already processing a request. Wait for it to finish, then retry.");
  }
  const config = validateHostConfig(payload.config);
  const key = JSON.stringify(config);
  if (key !== lmConfigKey) {
    lmStudio = new LmStudioTransport(config);
    lmConfigKey = key;
  }
  const controller = new AbortController();
  const done = processLmStudioInference(lmStudio, payload, controller.signal)
    .finally(() => { activeRequest = null; });
  activeRequest = { requestId, workerInstanceId, controller, done };
  return done;
}

if (globalThis.chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const workerUrl = chrome.runtime.getURL("src/background/service-worker.js");
    if (sender?.id !== chrome.runtime.id || sender.tab || (sender.url && sender.url !== workerUrl)) return false;
    if (message?.type === LM_STUDIO_CANCEL) {
      if (activeRequest?.requestId === message.requestId) activeRequest.controller.abort();
      return false;
    }
    if (message?.type === LM_STUDIO_MESSAGE) {
      const requestId = message.payload?.requestId;
      handleLmStudioInference(message.payload)
        .then((data) => sendResponse({ requestId, ok: true, data }))
        .catch((error) => sendResponse({
          requestId, ok: false,
          code: error instanceof LocalInferenceError ? error.code : "INFERENCE",
          error: error instanceof LocalInferenceError ? error.message : "Local inference failed. Check LM Studio and retry."
        }));
      return true;
    }
    if (message?.type !== OFFSCREEN_SLM_MESSAGE) return false;
    (async () => {
      if (typeof customLocalInferenceHandler !== "function") {
        sendResponse({
          ok: false,
          error:
            "Local SLM weights/runtime not mounted. Register your WebLLM/Transformers.js/ONNX handler in src/offscreen/slm-host.js."
        });
        return;
      }
      if (primaryBusy) {
        sendResponse({ ok: false, error: "The browser model is already processing a request." });
        return;
      }
      primaryBusy = true;
      try {
        const data = await customLocalInferenceHandler(message.payload);
        sendResponse({ ok: true, data });
      } finally {
        primaryBusy = false;
      }
    })().catch((err) => {
      sendResponse({ ok: false, code: err?.code, error: "Local SLM inference failed." });
    });
    return true;
  });
}
