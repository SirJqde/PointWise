(function () {
  const ns = (globalThis.PointWiseContent = globalThis.PointWiseContent || {});

  let trackingEnabled = false;
  let listenersRegistered = false;
  let mutationObserver = null;
  let mutationTimer = null;
  let lastDomSignature = "";

  const INTERACTIVE_QUERY =
    "a[href], button, input, select, textarea, summary, [role='button'], [role='link'], [role='menuitem'], [role='tab'], [role='checkbox'], [role='radio'], [role='switch'], [role='combobox'], [onclick], [ng-click], [data-bs-toggle], [data-pw-id]";

  function getInteractiveSignature() {
    const nodes = document.querySelectorAll(INTERACTIVE_QUERY);
    let sig = `${location.pathname}|${nodes.length}|`;
    const cap = Math.min(nodes.length, 45);
    for (let i = 0; i < cap; i += 1) {
      const n = nodes[i];
      if (n.closest("#pointwise-overlay-root, [data-pointwise-ui]")) continue;
      sig += `${n.tagName}:${(n.textContent || "").trim().slice(0, 18)}|`;
    }
    return sig;
  }

  function sendEvent(type, payload) {
    if (!trackingEnabled) return;
    try {
      chrome.runtime.sendMessage({ type, payload }).catch?.(() => {});
    } catch {
      // Ignore context invalidated errors
    }
  }

  function resolveInteractive(node) {
    if (!node || !node.closest) return null;
    if (node.closest("#pointwise-overlay-root, [data-pointwise-ui]")) return null;
    return node.closest(INTERACTIVE_QUERY);
  }

  function describeNode(el) {
    const tag = (el.tagName || "").toLowerCase();
    const inputType = tag === "input" ? (el.getAttribute("type") || el.type || "text").toLowerCase() : "";
    const label = (
      el.getAttribute("aria-label") ||
      el.innerText ||
      el.textContent ||
      el.getAttribute("placeholder") ||
      el.getAttribute("name") ||
      tag
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);

    return {
      pwId: el.getAttribute("data-pw-id") || "",
      tag,
      type: inputType,
      href: tag === "a" ? el.getAttribute("href") || "" : "",
      label
    };
  }

  function isTextEntryControl(el) {
    const tag = (el.tagName || "").toLowerCase();
    if (tag === "textarea") return true;
    if (tag !== "input") return false;
    const t = (el.getAttribute("type") || el.type || "text").toLowerCase();
    return !["submit", "button", "reset", "checkbox", "radio", "file"].includes(t);
  }

  function onClick(ev) {
    if (!trackingEnabled) return;
    const el = resolveInteractive(ev.target);
    if (!el) return;
    const info = describeNode(el);
    const eventKind = isTextEntryControl(el) ? "focus_input" : "click";
    sendEvent("pw:content:user_interaction", { ...info, eventKind, url: location.href });
  }

  function onChange(ev) {
    if (!trackingEnabled) return;
    const el = resolveInteractive(ev.target);
    if (!el) return;
    const info = describeNode(el);
    sendEvent("pw:content:user_interaction", { ...info, eventKind: "change", url: location.href });
  }

  function onKeyDown(ev) {
    if (!trackingEnabled || ev.key !== "Enter") return;
    const el = resolveInteractive(ev.target);
    if (!el || !isTextEntryControl(el)) return;
    const info = describeNode(el);
    sendEvent("pw:content:user_interaction", { ...info, eventKind: "commit", url: location.href });
  }

  function setupMutationObserver() {
    if (mutationObserver || !document.body) return;
    mutationObserver = new MutationObserver((mutations) => {
      if (!trackingEnabled) return;
      const meaningful = mutations.some((m) => {
        const t = m.target;
        if (t?.closest?.("#pointwise-overlay-root, [data-pointwise-ui]")) return false;
        return m.addedNodes.length > 0 || m.attributeName === "class" || m.attributeName === "aria-expanded";
      });
      if (!meaningful) return;
      clearTimeout(mutationTimer);
      mutationTimer = setTimeout(() => {
        if (!trackingEnabled) return;
        const sig = getInteractiveSignature();
        if (sig === lastDomSignature) return;
        lastDomSignature = sig;
        sendEvent("pw:content:page_mutated", { url: location.href });
      }, 450);
    });
    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "aria-expanded", "hidden"]
    });
  }

  function setTrackingEnabled(flag) {
    trackingEnabled = Boolean(flag);
    if (trackingEnabled) {
      lastDomSignature = getInteractiveSignature();
    }
    if (trackingEnabled && !listenersRegistered) {
      listenersRegistered = true;
      document.addEventListener("click", onClick, true);
      document.addEventListener("change", onChange, true);
      document.addEventListener("keydown", onKeyDown, true);
      setupMutationObserver();
    }
  }

  ns.setTrackingEnabled = setTrackingEnabled;
})();
