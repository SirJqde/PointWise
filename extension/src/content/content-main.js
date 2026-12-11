(function () {
  const ns = (globalThis.PointWiseContent = globalThis.PointWiseContent || {});

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    switch (message?.type) {
      case "pw:content:ping": {
        sendResponse({ ok: true, isTop: window === window.top, url: location.href });
        return false;
      }
      case "pw:content:scan_dom": {
        const snapshot = ns.filterDom(document, window, message.options || {});
        sendResponse({ ok: true, snapshot, isTop: window === window.top });
        return false;
      }
      case "pw:content:highlight_target": {
        const found = ns.highlightTarget(message.payload);
        ns.setTrackingEnabled(found);
        sendResponse({ ok: true, found });
        return false;
      }
      case "pw:content:clear_highlight": {
        ns.clearHighlight();
        ns.setTrackingEnabled(false);
        sendResponse({ ok: true });
        return false;
      }
      default:
        return false;
    }
  });
})();
