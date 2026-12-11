const OFFSCREEN_SLM_MESSAGE = "pw:slm:infer";

let customLocalInferenceHandler = null;

export function registerLocalSlmHandler(handlerFn) {
  customLocalInferenceHandler = handlerFn;
}

if (globalThis.chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
      const data = await customLocalInferenceHandler(message.payload);
      sendResponse({ ok: true, data });
    })().catch((err) => {
      sendResponse({ ok: false, error: err?.message || "Local SLM inference failed." });
    });
    return true;
  });
}
