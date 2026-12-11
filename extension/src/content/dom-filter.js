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

  function cleanText(raw, maxLen = 90) {
    const collapsed = String(raw || "").replace(/\s+/g, " ").trim();
    if (!collapsed) return "";
    return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 1)}…` : collapsed;
  }

  function isPointWiseUi(el) {
    if (!el || !el.closest) return false;
    return Boolean(el.closest("#pointwise-overlay-root, [data-pointwise-ui]"));
  }

  function isElementVisible(el, win) {
    if (!el || SKIP_TAGS.has(el.tagName)) return false;
    if (isPointWiseUi(el)) return false;
    if (el.hidden || el.getAttribute?.("aria-hidden") === "true") return false;
    if (el.getAttribute?.("tabindex") === "-1" && !el.matches?.("a[href],button,input,select,textarea")) {
      return false;
    }

    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hidden || cur.getAttribute?.("aria-hidden") === "true") return false;
      if (win?.getComputedStyle) {
        const style = win.getComputedStyle(cur);
        if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
          return false;
        }
      }
      cur = cur.parentElement;
    }

    if (typeof el.getBoundingClientRect === "function" && typeof el.getClientRects === "function") {
      const rects = el.getClientRects();
      if (rects && rects.length === 0) return false;
      const box = el.getBoundingClientRect();
      if (box && box.width === 0 && box.height === 0) return false;
    }

    return true;
  }

  function getLabelForInput(el, doc) {
    const id = el.getAttribute?.("id");
    if (id && doc.querySelector) {
      try {
        const escaped = globalThis.CSS?.escape ? CSS.escape(id) : id.replace(/"/g, '\\"');
        const labelEl = doc.querySelector(`label[for="${escaped}"]`);
        if (labelEl) return cleanText(labelEl.textContent, 80);
      } catch {
        // Ignore invalid selector characters
      }
    }
    const parentLabel = el.closest?.("label");
    if (parentLabel) return cleanText(parentLabel.textContent, 80);
    return "";
  }

  function extractLabel(el, doc) {
    const ariaLabel = el.getAttribute?.("aria-label");
    if (ariaLabel) return cleanText(ariaLabel);

    const labelledBy = el.getAttribute?.("aria-labelledby");
    if (labelledBy && doc.getElementById) {
      const refText = labelledBy
        .split(/\s+/)
        .map((id) => doc.getElementById(id)?.textContent || "")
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

    const text = cleanText(el.innerText || el.textContent);
    if (text) return text;

    const imgAlt = el.querySelector?.("img[alt]")?.getAttribute?.("alt");
    if (imgAlt) return cleanText(imgAlt);

    return cleanText(el.getAttribute?.("title") || el.getAttribute?.("name") || tag);
  }

  function extractContext(el) {
    const modal = el.closest?.("[role='dialog'], .modal.show, .modal[style*='display: block']");
    if (modal) {
      const heading = modal.querySelector?.("h1, h2, h3, h4, .modal-title");
      const title = cleanText(heading?.textContent || modal.getAttribute?.("aria-label"), 50);
      if (title) return `Modal: ${title}`;
    }

    const row = el.closest?.("tr");
    if (row) {
      const firstCell = row.querySelector?.("th, td");
      const rowText = cleanText(firstCell?.textContent, 45);
      if (rowText && rowText !== cleanText(el.textContent, 45)) {
        return `Row: ${rowText}`;
      }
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
        const area = cleanText(container.getAttribute?.("aria-label"), 30);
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
      const path = `${u.pathname}${u.search && u.search.length <= 45 ? u.search : ""}`;
      return cleanText(path, 70);
    } catch {
      return cleanText(rawHref, 70);
    }
  }

  function buildElementDescriptor(el, doc, id) {
    const tag = (el.tagName || "").toLowerCase();
    const type = tag === "input" ? (el.getAttribute?.("type") || el.type || "text").toLowerCase() : "";
    const role = el.getAttribute?.("role") || "";
    const label = extractLabel(el, doc);
    if (!label) return null;

    const item = { id, tag, label };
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
        .slice(0, 10)
        .map((o) => cleanText(o.textContent || o.label, 35))
        .filter(Boolean);
      if (opts.length) item.options = opts;
    }

    const state = {};
    if (el.disabled || el.getAttribute?.("aria-disabled") === "true") state.disabled = true;
    if (el.checked) state.checked = true;
    if (el.required) state.required = true;
    const expanded = el.getAttribute?.("aria-expanded");
    if (expanded === "true" || expanded === "false") state.expanded = expanded === "true";

    if ((tag === "input" && !BUTTON_INPUT_TYPES.has(type) && type !== "checkbox" && type !== "radio") || tag === "textarea") {
      if (typeof el.value === "string" && el.value.length > 0) state.hasValue = true;
    } else if (tag === "select" && el.selectedIndex > 0) {
      state.selected = true;
    }

    if (Object.keys(state).length > 0) {
      item.state = state;
    }

    return item;
  }

  function getPriorityScore(el) {
    if (el.closest?.("[role='dialog'], .modal.show")) return 4;
    if (el.closest?.("main, form, [role='main']")) return 3;
    if (el.closest?.("nav, header")) return 2;
    if (el.closest?.("footer")) return 0;
    return 1;
  }

  function filterDom(doc = document, win = window, options = {}) {
    const maxElements = options.maxElements || 120;
    const rawNodes = Array.from(doc.querySelectorAll?.(INTERACTIVE_SELECTOR) || []);
    const visibleNodes = [];

    for (const el of rawNodes) {
      if (!isElementVisible(el, win)) continue;
      visibleNodes.push(el);
    }

    visibleNodes.sort((a, b) => getPriorityScore(b) - getPriorityScore(a));

    const elements = [];
    const seenIds = new Set();
    let counter = 1;

    for (const el of visibleNodes) {
      if (elements.length >= maxElements) break;
      const pwId = `pw-${counter}`;
      el.setAttribute?.("data-pw-id", pwId);
      const descriptor = buildElementDescriptor(el, doc, pwId);
      if (!descriptor) continue;
      if (seenIds.has(pwId)) continue;
      seenIds.add(pwId);
      elements.push(descriptor);
      counter += 1;
    }

    const headings = Array.from(doc.querySelectorAll?.("h1, h2, h3") || [])
      .filter((h) => isElementVisible(h, win))
      .map((h) => cleanText(h.textContent, 80))
      .filter(Boolean)
      .slice(0, 6);

    const breadcrumbs = Array.from(doc.querySelectorAll?.("[aria-label*='breadcrumb' i] a, .breadcrumb li, .breadcrumb a") || [])
      .filter((b) => isElementVisible(b, win))
      .map((b) => cleanText(b.textContent, 40))
      .filter(Boolean)
      .slice(0, 6);

    const modalEl = doc.querySelector?.("[role='dialog'], .modal.show");
    const activeModal =
      modalEl && isElementVisible(modalEl, win)
        ? cleanText(modalEl.querySelector?.("h1, h2, h3, .modal-title")?.textContent || modalEl.getAttribute?.("aria-label"), 70)
        : "";

    return {
      url: String(win?.location?.href || doc.URL || ""),
      title: cleanText(doc.title, 100),
      headings,
      breadcrumbs,
      ...(activeModal ? { activeModal } : {}),
      elements
    };
  }

  ns.filterDom = filterDom;
})();
