(function () {
  const ns = (globalThis.PointWiseContent = globalThis.PointWiseContent || {});

  let unhookFileInputs = null;

  function ensureFileHook() {
    if (unhookFileInputs || typeof ns.hookFileInputs !== "function") return;
    unhookFileInputs = ns.hookFileInputs((_input, result) => {
      if (!result.ok && result.errors?.length) {
        ns.showToast?.(`PointWise File Check: ${result.errors.join(" ")}`, true);
      } else if (result.resizedBlob) {
        ns.showToast?.("PointWise File Check: Image validated and resized locally to fit portal limits.", false);
      }
    });
  }

  function stopFileHook() {
    if (unhookFileInputs) {
      unhookFileInputs();
      unhookFileInputs = null;
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    switch (message?.type) {
      case "pw:content:ping": {
        sendResponse({ ok: true, isTop: window === window.top, url: location.href });
        return false;
      }
      case "pw:content:scan_dom": {
        const opts = message.options || {};
        const runScan = () => {
          const snapshot = ns.filterDom(document, window, opts);
          sendResponse({ ok: true, snapshot, isTop: window === window.top });
        };
        if (opts.skipSettle || typeof ns.waitForSettleInfo !== "function") {
          runScan();
          return false;
        }
        ns.waitForSettleInfo(200, 1200, document)
          .then(runScan)
          .catch(runScan);
        return true;
      }
      case "pw:content:highlight_target": {
        const found = ns.highlightTarget(message.payload);
        ns.setTrackingEnabled(found);
        if (found) ensureFileHook();
        sendResponse({ ok: true, found });
        return false;
      }
      case "pw:content:clear_highlight": {
        ns.clearHighlight();
        ns.setTrackingEnabled(false);
        stopFileHook();
        sendResponse({ ok: true });
        return false;
      }
      default:
        return false;
    }
  });
})();
