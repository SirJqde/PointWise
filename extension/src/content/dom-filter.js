(function () {
  const ns = (globalThis.PointWiseContent = globalThis.PointWiseContent || {});

  const INTERACTIVE_SELECTOR = [
    "a[href]",
    "button",
    "input:not([type='hidden'])",
    "select",
    "textarea",
    "summary",
    "[role='button']",
    "[role='link']",
    "[role='textbox']",
    "[role='searchbox']",
    "[role='menuitem']",
    "[role='tab']",
    "[role='checkbox']",
    "[role='radio']",
    "[role='switch']",
    "[role='combobox']",
    "[onclick]",
    "[ng-click]",
    "[data-bs-toggle]",
    "[tabindex]"
  ].join(",");

  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "PATH"]);
  const BUTTON_INPUT_TYPES = new Set(["submit", "button", "reset"]);
  const PRIVATE_CONTAINER_SELECTOR =
    '#pointwise-overlay-root, #pointwise-host, [data-pointwise-ui], [data-private]:not([data-private="false"]), [data-sensitive]:not([data-sensitive="false"]), [data-lpignore]:not([data-lpignore="false"]), [data-1p-ignore]:not([data-1p-ignore="false"]), [data-bwignore]:not([data-bwignore="false"]), [data-dashlane-ignore]:not([data-dashlane-ignore="false"])';
  const AD_SELECTOR =
    '.ad, .ads, .ad-slot, .ad-banner, .ad-container, .advertisement, [data-ad], [data-ad-slot], [data-ad-client], [aria-label="advertisement" i], ins.adsbygoogle, iframe[src*="doubleclick.net"], iframe[src*="googlesyndication.com"]';
  const AD_WORD =
    /(?:^|[-_.\s])(ad|ads|adv|advert|advertisement|adunit|adslot|adbox|adbanner|adsense|adsbygoogle|sponsored|promo-banner)(?:$|[-_.\s])/i;
  const CLOSE_LABEL_RE = /\b(close|dismiss|skip|no thanks|not now)\b|×/i;
  const BOILERPLATE_RE =
    /\b(privacy policy|terms of use|terms and conditions|accessibility|screen reader|sitemap|copyright|disclaimer|cookie|feedback|rss)\b/i;
  const RECOVERY_RE = /\b(back|home|cancel|close|return|dashboard|menu|services)\b/i;
  const PRIMARY_ACTION_RE =
    /\b(apply|submit|next|continue|proceed|login|sign in|register|verify|search|save|confirm)\b/i;

  function cleanText(raw, maxLen = 80) {
    if (typeof ns.scrubText === "function") {
      return ns.scrubText(raw, maxLen);
    }
    const collapsed = String(raw || "").replace(/\s+/g, " ").trim();
    return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 1)}…` : collapsed;
  }

  function isInPrivateContainer(el) {
    return Boolean(el?.closest?.(PRIVATE_CONTAINER_SELECTOR));
  }

  function isAd(el) {
    if (!el) return false;
    if (el.closest?.(AD_SELECTOR)) return true;
    let cur = el;
    for (let i = 0; i < 7 && cur && cur.nodeType === 1; i += 1, cur = cur.parentElement) {
      const id = cur.getAttribute?.("id") || cur.id || "";
      if (id && AD_WORD.test(id)) return true;
      const cls = cur.getAttribute?.("class") || "";
      if (cls && AD_WORD.test(cls)) return true;
    }
    return false;
  }

  function isContentEditableElement(el) {
    return (
      Boolean(el?.isContentEditable) ||
      Boolean(el?.closest?.('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'))
    );
  }

  function isTypedControl(el) {
    const tag = (el?.tagName || "").toLowerCase();
    if (tag === "textarea" || isContentEditableElement(el)) return true;
    if (tag === "input") {
      const type = (el.getAttribute?.("type") || el.type || "text").toLowerCase();
      return !BUTTON_INPUT_TYPES.has(type);
    }
    return false;
  }

  function isElementVisible(el, win) {
    if (!el || SKIP_TAGS.has(el.tagName)) return false;
    if (isInPrivateContainer(el) || isAd(el)) return false;
    if (el.hidden || el.getAttribute?.("aria-hidden") === "true") return false;
    if (el.getAttribute?.("tabindex") === "-1" && !el.matches?.("a[href],button,input,select,textarea")) {
      return false;
    }

    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hidden || cur.getAttribute?.("aria-hidden") === "true") return false;
      if (win?.getComputedStyle) {
        const style = win.getComputedStyle(cur);
        if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") <= 0.05) {
          return false;
        }
      }
      cur = cur.parentElement;
    }

    if (typeof el.getBoundingClientRect === "function" && typeof el.getClientRects === "function") {
      const rects = el.getClientRects();
      if (rects && rects.length === 0) return false;
      const box = el.getBoundingClientRect();
      if (box && (box.width < 2 || box.height < 2)) return false;
    }
    return true;
  }

  function queryAllDeep(root, selector) {
    const out = [];
    if (!root?.querySelectorAll) return out;
    root.querySelectorAll(selector).forEach((el) => out.push(el));
    if (typeof document !== "undefined" && typeof document.createTreeWalker === "function" && typeof NodeFilter !== "undefined") {
      const startNode = root.body || root.documentElement || root;
      const walker = document.createTreeWalker(startNode, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode();
      while (node) {
        if (node.id !== "pointwise-overlay-root" && node.id !== "pointwise-host" && node.shadowRoot) {
          out.push(...queryAllDeep(node.shadowRoot, selector));
        }
        node = walker.nextNode();
      }
      return out;
    }
    root.querySelectorAll("*").forEach((el) => {
      if (el.id === "pointwise-overlay-root" || el.id === "pointwise-host") return;
      if (el.shadowRoot) {
        out.push(...queryAllDeep(el.shadowRoot, selector));
      }
    });
    return out;
  }

  function findByPwId(pwId, root = document) {
    if (!pwId) return null;
    const escaped = globalThis.CSS?.escape ? CSS.escape(pwId) : String(pwId).replace(/"/g, '\\"');
    const hits = queryAllDeep(root, `[data-pw-id="${escaped}"]`);
    return hits[0] || null;
  }

  function getLabelForInput(el, doc) {
    const id = el.getAttribute?.("id");
    if (id && doc.querySelector) {
      try {
        const escaped = globalThis.CSS?.escape ? CSS.escape(id) : id.replace(/"/g, '\\"');
        const labelEl = doc.querySelector(`label[for="${escaped}"]`);
        if (labelEl && !isInPrivateContainer(labelEl)) return cleanText(labelEl.textContent, 80);
      } catch {
        // Ignore invalid selector id
      }
    }
    const parentLabel = el.closest?.("label");
    if (parentLabel && !isInPrivateContainer(parentLabel)) return cleanText(parentLabel.textContent, 80);
    return "";
  }

  function extractLabel(el, doc) {
    const ariaLabel = el.getAttribute?.("aria-label");
    if (ariaLabel) return cleanText(ariaLabel);

    const labelledBy = el.getAttribute?.("aria-labelledby");
    if (labelledBy && doc.getElementById) {
      const refText = labelledBy
        .split(/\s+/)
        .map((id) => {
          const refEl = doc.getElementById(id);
          if (!refEl || isInPrivateContainer(refEl) || isTypedControl(refEl)) return "";
          return refEl.textContent || "";
        })
        .join(" ");
      if (cleanText(refText)) return cleanText(refText);
    }

    const tag = (el.tagName || "").toLowerCase();
    const inputType = (el.getAttribute?.("type") || el.type || "").toLowerCase();

    if (tag === "input" || tag === "select" || tag === "textarea") {
      const associated = getLabelForInput(el, doc);
      if (associated) return associated;
      if (tag === "input" && BUTTON_INPUT_TYPES.has(inputType) && el.value) {
        return cleanText(el.value);
      }
      const placeholder = el.getAttribute?.("placeholder");
      if (placeholder) return cleanText(placeholder);
      const title = el.getAttribute?.("title");
      if (title) return cleanText(title);
      const nameAttr = el.getAttribute?.("name");
      if (nameAttr) return cleanText(nameAttr.replace(/[_-]+/g, " "));
      return inputType ? `${tag} (${inputType})` : tag;
    }

    if (!isContentEditableElement(el)) {
      const text = cleanText(el.innerText || el.textContent);
      if (text) return text;
    }

    const imgAlt = el.querySelector?.("img[alt]")?.getAttribute?.("alt");
    if (imgAlt) return cleanText(imgAlt);

    return cleanText(el.getAttribute?.("title") || el.getAttribute?.("name") || "");
  }

  function extractContext(el) {
    const modal = el.closest?.("[role='dialog'], .modal.show, .modal[style*='display: block']");
    if (modal) {
      const heading = modal.querySelector?.("h1, h2, h3, h4, .modal-title");
      const title = cleanText(heading?.textContent || modal.getAttribute?.("aria-label"), 45);
      if (title) return `Modal: ${title}`;
    }

    const row = el.closest?.("tr");
    if (row) {
      const firstCell = row.querySelector?.("th, td");
      const rowText = cleanText(firstCell?.textContent, 40);
      if (rowText && rowText !== cleanText(el.textContent, 40)) return `Row: ${rowText}`;
    }

    const form = el.closest?.("form, fieldset");
    if (form) {
      const legend = form.querySelector?.("legend, h1, h2, h3, h4");
      const formLabel = cleanText(legend?.textContent || form.getAttribute?.("aria-label"), 45);
      if (formLabel) return formLabel;
    }

    let container = el.parentElement;
    for (let depth = 0; depth < 4 && container; depth += 1) {
      const heading = container.querySelector?.(":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > .card-header");
      if (heading) {
        const text = cleanText(heading.textContent, 45);
        if (text) return text;
      }
      const tag = (container.tagName || "").toLowerCase();
      if (tag === "nav" || tag === "header" || tag === "footer" || tag === "main") {
        const area = cleanText(container.getAttribute?.("aria-label"), 28);
        return area ? `${tag}: ${area}` : tag;
      }
      container = container.parentElement;
    }
    return "";
  }

  function compactHref(rawHref) {
    if (!rawHref || rawHref.startsWith("javascript:") || rawHref === "#") return "";
    try {
      const u = new URL(rawHref, "https://placeholder.local");
      const path = `${u.pathname}${u.search && u.search.length <= 35 ? u.search : ""}`;
      return cleanText(path, 60);
    } catch {
      return cleanText(rawHref, 60);
    }
  }

  function isElementInViewport(el, win) {
    if (typeof el.getBoundingClientRect !== "function") return true;
    const rect = el.getBoundingClientRect();
    if (!rect) return true;
    const vh = win?.innerHeight || 800;
    const vw = win?.innerWidth || 1280;
    return rect.bottom >= 0 && rect.right >= 0 && rect.top <= vh && rect.left <= vw;
  }

  function getPriorityScore(el, inViewport, coverEl) {
    let score = 0;
    if (coverEl && coverEl.contains?.(el)) score += 45;
    if (el.closest?.("[role='dialog'], .modal.show")) score += 40;
    if (inViewport) score += 15;
    if (el.closest?.("main, form, [role='main']")) score += 12;
    const tag = (el.tagName || "").toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") {
      score += 14;
    } else if (tag === "button" || el.getAttribute?.("role") === "button") {
      score += 8;
    }
    if (el.closest?.("nav, header")) score += 4;
    if (el.closest?.("footer")) score -= 10;
    return score;
  }

  function scoreDescriptorRelevance(descriptor, el, terms, isRecovery) {
    let delta = 0;
    const label = String(descriptor.label || "").toLowerCase();
    const haystack = `${label} ${String(descriptor.context || "").toLowerCase()} ${String(descriptor.href || "").toLowerCase()}`;
    let matched = 0;
    for (const term of terms) {
      if (term && haystack.includes(term)) {
        delta += 22;
        matched += 1;
        if (matched >= 3) break;
      }
    }
    if (isRecovery && (RECOVERY_RE.test(label) || el.closest?.("[aria-label*='breadcrumb' i], .breadcrumb"))) {
      delta += 35;
    }
    if (PRIMARY_ACTION_RE.test(label) && !el.closest?.("footer")) {
      delta += 8;
    }
    if (matched === 0 && BOILERPLATE_RE.test(label)) {
      delta -= 25;
    }
    return delta;
  }

  function findCover(doc = document, win = window) {
    if (typeof doc.elementsFromPoint !== "function") return null;
    const vw = win?.innerWidth || 1280;
    const vh = win?.innerHeight || 800;
    const minArea = vw * vh * 0.6;

    for (const hit of doc.elementsFromPoint(Math.floor(vw / 2), Math.floor(vh / 2))) {
      if (isInPrivateContainer(hit)) continue;
      let cur = hit;
      while (cur && cur !== doc.documentElement) {
        if (cur.nodeType === 1 && win?.getComputedStyle) {
          if (isInPrivateContainer(cur)) break;
          const style = win.getComputedStyle(cur);
          const z = parseInt(style.zIndex, 10);
          if ((style.position === "fixed" || style.position === "absolute") && !Number.isNaN(z) && z > 0) {
            const r = cur.getBoundingClientRect();
            const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
            const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
            if (w * h > minArea) return cur;
          }
        }
        cur = cur.parentElement;
      }
    }
    return null;
  }

  function findClose(cover, doc = document, win = window) {
    if (!cover) return null;
    const candidates = queryAllDeep(cover, 'button, [role="button"], a[href], [aria-label]');
    let currentOrigin = "https://local.test";
    let baseHref = "https://local.test/";
    try {
      if (win?.location?.origin && win.location.origin !== "null") {
        currentOrigin = win.location.origin;
        baseHref = win.location.href;
      }
    } catch {
      // Fallback for test documents
    }

    for (const el of candidates) {
      if (!isElementVisible(el, win)) continue;
      if ((el.tagName || "").toLowerCase() === "a" && el.getAttribute?.("href")) {
        const rawHref = el.getAttribute("href").trim();
        if (rawHref && !rawHref.startsWith("#")) {
          try {
            if (new URL(rawHref, baseHref).origin !== currentOrigin) continue;
          } catch {
            continue;
          }
        }
      }
      const label = extractLabel(el, doc);
      if (label && CLOSE_LABEL_RE.test(label)) return el;
    }
    return null;
  }

  function buildElementDescriptor(el, doc, id, iframeSrcs, inViewport) {
    const tag = (el.tagName || "").toLowerCase();
    const type = tag === "input" ? (el.getAttribute?.("type") || el.type || "text").toLowerCase() : "";
    const role = el.getAttribute?.("role") || "";
    const label = extractLabel(el, doc);
    if (!label && !["input", "select", "textarea"].includes(tag)) return null;

    const finalLabel = label || (type ? `${tag} (${type})` : tag);
    const item = { id, tag, label: finalLabel };
    if (type) item.type = type;
    if (role && role !== tag) item.role = role;

    const ctx = extractContext(el);
    if (ctx) item.context = ctx;

    if (tag === "a") {
      const href = compactHref(el.getAttribute?.("href"));
      if (href) item.href = href;
    }

    if (tag === "select" && el.options) {
      const opts = Array.from(el.options)
        .slice(0, 8)
        .map((o) => cleanText(o.textContent || o.label, 30))
        .filter(Boolean);
      if (opts.length) item.options = opts;
    }

    const nameAttr = el.getAttribute?.("name") || "";
    const autocomplete = (el.getAttribute?.("autocomplete") || "").toLowerCase();
    const surrounding = el.parentElement?.textContent || "";

    let sensitivity = "normal";
    if (typeof ns.detectSensitivity === "function") {
      sensitivity = ns.detectSensitivity(`${finalLabel} ${nameAttr}`, surrounding, iframeSrcs);
    }
    if (
      sensitivity === "normal" &&
      (type === "password" ||
        /\b(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)\b/.test(autocomplete) ||
        (typeof ns.isSensitiveField === "function" && ns.isSensitiveField(finalLabel, nameAttr)))
    ) {
      sensitivity = "sensitive";
    }
    if (sensitivity !== "normal") item.sensitivity = sensitivity;

    const state = {};
    if (el.disabled || el.getAttribute?.("aria-disabled") === "true") state.disabled = true;
    if (el.checked) state.checked = true;
    if (el.required) state.required = true;
    if (inViewport) state.inViewport = true;
    const expanded = el.getAttribute?.("aria-expanded");
    if (expanded === "true" || expanded === "false") state.expanded = expanded === "true";

    if ((tag === "input" && !BUTTON_INPUT_TYPES.has(type) && type !== "checkbox" && type !== "radio" && type !== "file") || tag === "textarea") {
      if (typeof el.value === "string" && el.value.length > 0) state.hasValue = true;
    } else if (tag === "select" && el.selectedIndex > 0) {
      state.selected = true;
    }

    if (Object.keys(state).length > 0) item.state = state;
    return item;
  }

  function sanitizeUrl(rawUrl) {
    if (!rawUrl) return "";
    try {
      const u = new URL(rawUrl);
      return `${u.origin}${u.pathname}`;
    } catch {
      return String(rawUrl).split(/[?#]/)[0];
    }
  }

  function isNoiseMutation(m) {
    const checkNode = (n) => {
      const el = n?.nodeType === 1 ? n : n?.parentElement;
      return Boolean(el && (isInPrivateContainer(el) || el.closest?.('[role="timer"]') || isAd(el)));
    };
    if (checkNode(m.target)) return true;
    if (m.type === "childList") {
      const nodes = [...Array.from(m.addedNodes || []), ...Array.from(m.removedNodes || [])];
      if (nodes.length > 0 && nodes.every(checkNode)) return true;
    }
    return false;
  }

  function waitForSettleInfo(quietMs = 220, maxMs = 1500, doc = document) {
    if (typeof MutationObserver === "undefined" || !doc?.documentElement) {
      return Promise.resolve({ settled: true, waitedMs: 0, mutations: 0 });
    }
    return new Promise((resolve) => {
      const start = Date.now();
      let quietTimer = null;
      let mutations = 0;

      const finish = (settled) => {
        if (quietTimer) clearTimeout(quietTimer);
        clearTimeout(maxTimer);
        observer.disconnect();
        resolve({ settled, waitedMs: Date.now() - start, mutations });
      };

      const observer = new MutationObserver((records) => {
        const real = records.filter((r) => !isNoiseMutation(r));
        if (real.length === 0) return;
        mutations += real.length;
        if (quietTimer) clearTimeout(quietTimer);
        quietTimer = setTimeout(() => finish(true), quietMs);
      });

      const maxTimer = setTimeout(() => finish(false), maxMs);
      observer.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
      quietTimer = setTimeout(() => finish(true), quietMs);
    });
  }

  function filterDom(doc = document, win = window, options = {}) {
    const maxElements = options.maxElements || 90;
    const relevanceTerms = Array.isArray(options.relevanceTerms)
      ? options.relevanceTerms.map((t) => String(t).toLowerCase()).filter((t) => t.length >= 2)
      : [];
    const isRecovery = Boolean(options.isRecovery);
    const coverEl = findCover(doc, win);
    const closeBtn = coverEl ? findClose(coverEl, doc, win) : null;
    const rawNodes = queryAllDeep(doc, INTERACTIVE_SELECTOR);
    const iframeSrcs = Array.from(doc.querySelectorAll?.("iframe") || [])
      .map((f) => f.src || f.getAttribute?.("src"))
      .filter(Boolean);

    const built = [];
    const seenSignatures = new Set();

    for (const el of rawNodes) {
      if (!isElementVisible(el, win)) continue;
      const inViewport = isElementInViewport(el, win);
      const descriptor = buildElementDescriptor(el, doc, "pw-tmp", iframeSrcs, inViewport);
      if (!descriptor) continue;

      const sig = `${descriptor.tag}|${descriptor.label}|${descriptor.href || ""}|${descriptor.context || ""}`;
      if (el !== closeBtn && seenSignatures.has(sig)) continue;
      seenSignatures.add(sig);

      const baseScore = getPriorityScore(el, inViewport, coverEl);
      const relScore = scoreDescriptorRelevance(descriptor, el, relevanceTerms, isRecovery);
      built.push({ el, descriptor, score: baseScore + relScore + (el === closeBtn ? 100 : 0) });
    }

    built.sort((a, b) => b.score - a.score);

    const elements = [];
    let counter = 1;
    let closeTargetId = null;

    for (const entry of built.slice(0, maxElements)) {
      const pwId = `pw-${counter}`;
      entry.descriptor.id = pwId;
      entry.el.setAttribute?.("data-pw-id", pwId);
      if (entry.el === closeBtn) closeTargetId = pwId;
      elements.push(entry.descriptor);
      counter += 1;
    }

    const headings = Array.from(doc.querySelectorAll?.("h1, h2, h3") || [])
      .filter((h) => isElementVisible(h, win))
      .map((h) => cleanText(h.textContent, 75))
      .filter(Boolean)
      .slice(0, 5);

    const breadcrumbs = Array.from(doc.querySelectorAll?.("[aria-label*='breadcrumb' i] a, .breadcrumb li, .breadcrumb a") || [])
      .filter((b) => isElementVisible(b, win))
      .map((b) => cleanText(b.textContent, 35))
      .filter(Boolean)
      .slice(0, 5);

    const modalEl = doc.querySelector?.("[role='dialog'], .modal.show");
    const activeModal =
      modalEl && isElementVisible(modalEl, win)
        ? cleanText(modalEl.querySelector?.("h1, h2, h3, .modal-title")?.textContent || modalEl.getAttribute?.("aria-label"), 65)
        : "";

    const snapshot = {
      url: sanitizeUrl(win?.location?.href || doc.URL || ""),
      title: cleanText(doc.title, 90),
      headings,
      breadcrumbs,
      elements
    };

    if (activeModal) snapshot.activeModal = activeModal;
    if (closeTargetId) {
      snapshot.blockingCover = {
        closeTargetId,
        label: extractLabel(closeBtn, doc)
      };
    }

    return snapshot;
  }

  ns.isAd = isAd;
  ns.queryAllDeep = queryAllDeep;
  ns.findByPwId = findByPwId;
  ns.findCover = findCover;
  ns.findClose = findClose;
  ns.waitForSettleInfo = waitForSettleInfo;
  ns.filterDom = filterDom;
})();
