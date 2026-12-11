import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), "utf8"));
}

export function loadContentModulesInVm() {
  const files = [
    "extension/src/content/scrubber.js",
    "extension/src/content/sensitivity.js",
    "extension/src/content/file-validator.js",
    "extension/src/content/dom-filter.js"
  ];
  const sandbox = {
    globalThis: {},
    URL,
    CSS: { escape: (s) => String(s).replace(/["\\]/g, "\\$&") },
    setTimeout,
    clearTimeout,
    Date
  };
  sandbox.globalThis = sandbox;
  for (const rel of files) {
    const code = fs.readFileSync(path.join(ROOT, rel), "utf8");
    vm.runInNewContext(code, sandbox);
  }
  return sandbox.PointWiseContent;
}

export function loadDomFilterInVm() {
  return loadContentModulesInVm().filterDom;
}

export class MockElement {
  constructor(tag, attrs = {}, children = []) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.children = [];
    this.parentElement = null;
    this._text = "";
    this.hidden = Boolean(attrs.hidden);
    this.disabled = Boolean(attrs.disabled);
    this.checked = Boolean(attrs.checked);
    this.required = Boolean(attrs.required);
    this.value = attrs.value || "";
    this.isContentEditable = attrs.contenteditable === "true" || attrs.contenteditable === "";
    this.selectedIndex = Number(attrs.selectedIndex || 0);
    this.options = attrs.options || null;
    this.shadowRoot = null;
    this._style = attrs._style || {};
    this._rect = attrs._rect || { top: 10, left: 10, right: 110, bottom: 42, width: 100, height: 32 };
    for (const child of children) {
      if (typeof child === "string") this._text += child;
      else this.appendChild(child);
    }
  }

  attachShadow({ mode = "open" } = {}) {
    const root = new MockElement("#shadow-root");
    root._mode = mode;
    this.shadowRoot = root;
    return root;
  }

  appendChild(el) {
    el.parentElement = this;
    this.children.push(el);
    return el;
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? String(this.attrs[name]) : null;
  }

  setAttribute(name, val) {
    this.attrs[name] = String(val);
    if (name === "hidden") this.hidden = true;
  }

  get type() {
    return this.attrs.type || "";
  }

  get id() {
    return this.attrs.id || "";
  }

  get textContent() {
    const childText = this.children.map((c) => c.textContent).join(" ");
    return `${this._text} ${childText}`.replace(/\s+/g, " ").trim();
  }

  get innerText() {
    return this.textContent;
  }

  getBoundingClientRect() {
    return this._rect;
  }

  getClientRects() {
    return this._rect.width === 0 && this._rect.height === 0 ? [] : [this._rect];
  }

  contains(target) {
    let cur = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  matches(selectorGroup) {
    return selectorGroup.split(",").some((sel) => matchSingleSelector(this, sel.trim()));
  }

  closest(selectorGroup) {
    let cur = this;
    while (cur) {
      if (cur.matches(selectorGroup)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selectorGroup) {
    const out = [];
    const directOnly = selectorGroup.includes(":scope >");
    if (directOnly) {
      const cleaned = selectorGroup
        .split(",")
        .map((s) => s.replace(":scope >", "").trim())
        .join(",");
      for (const child of this.children) {
        if (child.matches(cleaned)) out.push(child);
      }
      return out;
    }
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selectorGroup)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selectorGroup) {
    return this.querySelectorAll(selectorGroup)[0] || null;
  }
}

function matchSingleSelector(el, sel) {
  if (!sel) return false;
  if (sel === "*") return true;
  if (sel === "#pointwise-overlay-root") return el.attrs.id === "pointwise-overlay-root";
  if (sel === "#pointwise-host") return el.attrs.id === "pointwise-host";
  if (sel.startsWith("[") && sel.endsWith("]")) {
    const inner = sel.slice(1, -1);
    const notIdx = inner.indexOf(":not(");
    const cleanInner = notIdx !== -1 ? inner.slice(0, notIdx) : inner;
    const eq = cleanInner.indexOf("=");
    if (eq === -1) return el.getAttribute(cleanInner) !== null;
    const key = cleanInner.slice(0, eq).replace(/\*$/, "").trim();
    const val = cleanInner.slice(eq + 1).replace(/^['"]|['"]$/g, "");
    const actual = el.getAttribute(key);
    return cleanInner.includes("*=") ? Boolean(actual && actual.toLowerCase().includes(val.toLowerCase())) : actual === val;
  }
  const notMatch = sel.match(/^(\[[^\]]+\]):not\(\[([^\]]+)\]\)$/);
  if (notMatch) {
    const attrName = notMatch[1].slice(1, -1);
    const [negKey, negVal] = notMatch[2].split("=");
    const hasAttr = el.getAttribute(attrName) !== null;
    const cleanVal = negVal?.replace(/^['"]|['"]$/g, "");
    return hasAttr && el.getAttribute(negKey) !== cleanVal;
  }
  if (sel.startsWith(".")) {
    const classes = (el.attrs.class || "").split(/\s+/);
    const parts = sel.slice(1).split(".");
    return parts.every((c) => classes.includes(c));
  }
  if (sel === "a[href]") return el.tagName === "A" && el.getAttribute("href") !== null;
  if (sel === "img[alt]") return el.tagName === "IMG" && el.getAttribute("alt") !== null;
  if (sel === "ins.adsbygoogle") return el.tagName === "INS" && (el.attrs.class || "").includes("adsbygoogle");
  if (sel === "label[for]" || sel.startsWith('label[for="')) {
    const m = sel.match(/^label\[for="(.+)"\]$/);
    return el.tagName === "LABEL" && (m ? el.getAttribute("for") === m[1] : el.getAttribute("for") !== null);
  }
  if (sel === "input:not([type='hidden'])") {
    return el.tagName === "INPUT" && (el.getAttribute("type") || "text").toLowerCase() !== "hidden";
  }
  if (sel.includes(" ")) {
    const parts = sel.split(/\s+/);
    const last = parts[parts.length - 1];
    if (!matchSingleSelector(el, last)) return false;
    let cur = el.parentElement;
    while (cur) {
      if (matchSingleSelector(cur, parts[0])) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  return el.tagName === sel.toUpperCase();
}

export function createMockDocument({
  title = "Portal",
  url = "https://sevasindhuservices.karnataka.gov.in/",
  rootChildren = [],
  coverHits = []
} = {}) {
  const body = new MockElement("body", {}, rootChildren);
  const html = new MockElement("html", {}, [body]);
  const parsedUrl = new URL(url);
  const doc = {
    title,
    URL: url,
    documentElement: html,
    body,
    querySelectorAll: (s) => body.querySelectorAll(s),
    querySelector: (s) => body.querySelector(s),
    elementsFromPoint: () => coverHits,
    getElementById: (id) => {
      const walk = (n) => {
        if (n.attrs?.id === id) return n;
        for (const c of n.children || []) {
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(body);
    }
  };
  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    location: {
      href: parsedUrl.href,
      origin: parsedUrl.origin,
      pathname: parsedUrl.pathname
    },
    getComputedStyle: (el) => ({
      display: el._style?.display || "block",
      visibility: el._style?.visibility || "visible",
      opacity: el._style?.opacity || "1",
      position: el._style?.position || "static",
      zIndex: el._style?.zIndex || "auto"
    })
  };
  return { doc, win };
}
