"use strict";
(() => {
  // lib/scrubber.ts
  var SENSITIVE_FIELD_PATTERNS = [
    /password/i,
    /passcode/i,
    /pin\b/i,
    /credit.?card/i,
    /card.?number/i,
    /cvv|cvc|csc/i,
    /expir/i,
    /otp/i,
    /one.?time/i,
    /verification.?code/i,
    /aadhaar|aadhar/i,
    /pan.?number/i,
    /ssn|social.?security/i,
    /passport.?number/i,
    /date.?of.?birth|dob\b/i
  ];
  var PII_TEXT_PATTERNS = [
    // Email
    /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g,
    // Phone (Indian / international)
    /(\+?\d[\s\-]?){9,13}/g,
    // Aadhaar
    /\b\d{4}\s?\d{4}\s?\d{4}\b/g,
    // PAN
    /\b[A-Z]{5}\d{4}[A-Z]\b/g,
    // SSN
    /\b\d{3}-\d{2}-\d{4}\b/g
  ];
  var REDACTED = "[REDACTED]";
  var MAX_TEXT_LENGTH = 120;
  function isSensitiveField(label, name) {
    const haystack = `${label} ${name ?? ""}`;
    return SENSITIVE_FIELD_PATTERNS.some((re) => re.test(haystack));
  }
  function scrubText(raw) {
    let s = raw;
    for (const re of PII_TEXT_PATTERNS) {
      s = s.replace(re, REDACTED);
    }
    return s.length > MAX_TEXT_LENGTH ? s.slice(0, MAX_TEXT_LENGTH) + "\u2026" : s;
  }

  // lib/snapshot.ts
  var MAX_ELEMENTS = 100;
  function buildSnapshot() {
    const rawElements = [];
    const seenSelectors = /* @__PURE__ */ new Set();
    const vh = window.innerHeight || 800;
    const vw = window.innerWidth || 1280;
    document.querySelectorAll(
      'a[href], button, input, select, textarea, [role="button"], [role="link"], [role="textbox"], [role="combobox"], [role="searchbox"], [role="menuitem"], [role="tab"], [tabindex]'
    ).forEach((el) => {
      if (el.closest("#pointwise-host")) return;
      if (!isVisible(el)) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const label = getLabel(el);
      const name = el.name ?? "";
      const inputType = el.type?.toLowerCase();
      if (isSensitiveField(label, name)) return;
      if (inputType === "password" || inputType === "hidden") return;
      const tag = el.tagName.toLowerCase();
      if (!label && tag !== "input" && tag !== "select" && tag !== "textarea") {
        return;
      }
      const selector = buildSelector(el);
      if (!selector || seenSelectors.has(selector)) return;
      seenSelectors.add(selector);
      const inViewport = rect.bottom >= 0 && rect.right >= 0 && rect.top <= vh && rect.left <= vw;
      const isPrimaryControl = tag === "input" || tag === "button" || tag === "select" || tag === "textarea" || el.getAttribute("role") === "button";
      const priority = (inViewport ? 10 : 0) + (isPrimaryControl ? 5 : 0);
      const item = {
        selector,
        role: el.getAttribute("role") ?? tag,
        label: scrubText(label),
        tagName: tag,
        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        },
        visible: true,
        inViewport,
        disabled: el.disabled ?? false,
        _priority: priority
      };
      if (tag === "input" && inputType) item.inputType = inputType;
      if (inputType === "file") item.hasFileInput = true;
      rawElements.push(item);
    });
    rawElements.sort((a, b) => b._priority - a._priority);
    const elements = rawElements.slice(0, MAX_ELEMENTS).map(({ _priority: _p, ...rest }) => rest);
    return {
      url: location.href,
      title: scrubText(document.title),
      elements
    };
  }
  function isVisible(el) {
    if (el.getAttribute("aria-hidden") === "true") return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && parseFloat(style.opacity || "1") > 0.05;
  }
  function getLabel(el) {
    const id = el.id;
    const associatedLabel = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent : void 0;
    return el.getAttribute("aria-label")?.trim() || el.getAttribute("placeholder")?.trim() || associatedLabel?.trim() || el.getAttribute("title")?.trim() || el.value?.trim?.() || el.textContent?.replace(/\s+/g, " ").trim().slice(0, 80) || "";
  }
  function isUniqueSelector(sel) {
    try {
      return document.querySelectorAll(sel).length === 1;
    } catch {
      return false;
    }
  }
  function attrSelector(attr, value) {
    const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `[${attr}="${escaped}"]`;
  }
  function buildSelector(el) {
    if (el.id) {
      const idSel = `#${CSS.escape(el.id)}`;
      if (isUniqueSelector(idSel)) return idSel;
    }
    for (const attr of ["data-testid", "aria-label", "name", "placeholder"]) {
      const val = el.getAttribute(attr);
      if (val && val.length < 80) {
        const sel = `${el.tagName.toLowerCase()}${attrSelector(attr, val)}`;
        if (isUniqueSelector(sel)) return sel;
      }
    }
    return buildPathSelector(el);
  }
  function buildPathSelector(el) {
    const parts = [];
    let cur = el;
    while (cur && cur.tagName.toLowerCase() !== "html") {
      if (cur.id) {
        const idSel = `#${CSS.escape(cur.id)}`;
        if (isUniqueSelector(idSel)) {
          parts.unshift(idSel);
          break;
        }
      }
      const parent = cur.parentElement;
      const tag = cur.tagName.toLowerCase();
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const curTag = cur.tagName;
      const siblings = Array.from(parent.children).filter(
        (c) => c.tagName === curTag
      );
      const idx = siblings.indexOf(cur) + 1;
      parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${idx})` : tag);
      cur = parent;
    }
    return parts.join(" > ");
  }

  // ml/scripts/snapshot-entry.ts
  window.buildSnapshot = buildSnapshot;
})();
