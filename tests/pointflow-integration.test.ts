// ============================================================
// Tests — pointflow-integration.test.ts
// Covers PointFlow SLM ranking, model choice routing, proxy
// server client grounding, and background navigation orchestration.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzePageForPointFlow, toSnapshotElements } from "../lib/ai-planner.js";
import { requestProxyNavigationDecision } from "../lib/gemini-client.js";
import {
  formatEngineSummary,
  loadExtensionSettings,
  saveExtensionSettings,
} from "../lib/settings.js";
import type { PointFlowElementDescriptor } from "../lib/types.js";

const SAMPLE_ELEMENTS: PointFlowElementDescriptor[] = [
  {
    index: 3,
    tag: "a",
    type: "link",
    text: "About Us",
    isVisible: true,
    isEnabled: true,
    isInViewport: true,
    rect: { x: 10, y: 10, width: 80, height: 24 },
  },
  {
    index: 7,
    tag: "button",
    type: "button",
    text: "Apply for License",
    headingContext: "Driver Services",
    isVisible: true,
    isEnabled: true,
    isInViewport: true,
    rect: { x: 10, y: 80, width: 140, height: 36 },
  },
  {
    index: 9,
    tag: "button",
    type: "button",
    text: "Renew License",
    headingContext: "Driver Services",
    isVisible: true,
    isEnabled: true,
    isInViewport: true,
    rect: { x: 160, y: 80, width: 140, height: 36 },
  },
];

describe("PointFlow + SLM + Model Choice + Proxy integration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("maps PointFlow descriptors to SnapshotElements preserving true element indices", () => {
    const mapped = toSnapshotElements(SAMPLE_ELEMENTS);
    expect(mapped.indexByPosition).toEqual([3, 7, 9]);
    expect(mapped.snapshotElements[1]?.label).toBe("Apply for License");
    expect(mapped.snapshotElements[1]?.context).toBe("Driver Services");
  });

  it("uses local SLM with zero proxy calls when local confidence is high in hybrid mode", async () => {
    const proxySpy = vi.fn();
    const res = await analyzePageForPointFlow({
      goal: "Apply for driver license",
      pageContext: { title: "DMV", url: "https://dmv.example" },
      elements: SAMPLE_ELEMENTS,
      engineMode: "hybrid",
      proxyFallback: proxySpy,
      rankCandidates: async (_goal, elems) => [
        { index: 1, element: elems[1]!, score: 0.89, action: "click" },
        { index: 2, element: elems[2]!, score: 0.41, action: "click" },
        { index: 0, element: elems[0]!, score: 0.12, action: "click" },
      ],
    });

    expect(proxySpy).not.toHaveBeenCalled();
    expect(res.type).toBe("single");
    expect(res.plannerSource).toBe("local");
    if (res.type === "single") {
      expect(res.result.elementIndex).toBe(7);
      expect(res.result.autoClick).toBe(true);
      expect(res.result.confidence).toBeGreaterThan(0.7);
    }
  });

  it("escalates to chosen proxy model in hybrid mode when local SLM is ambiguous", async () => {
    const proxySpy = vi.fn(async () => ({
      type: "single" as const,
      plannerSource: "proxy" as const,
      result: {
        elementIndex: 9,
        instruction: 'Click "Renew License"',
        reason: "Goal asks to renew",
        confidence: 0.92,
        autoClick: true,
      },
    }));

    const res = await analyzePageForPointFlow({
      goal: "Renew my license",
      pageContext: { title: "DMV", url: "https://dmv.example" },
      elements: SAMPLE_ELEMENTS,
      engineMode: "hybrid",
      geminiModel: "qwen/qwen-2.5-72b-instruct:free",
      aiProxyUrl: "https://custom-proxy.example",
      proxyFallback: proxySpy,
      rankCandidates: async (_goal, elems) => [
        { index: 1, element: elems[1]!, score: 0.56, action: "click" },
        { index: 2, element: elems[2]!, score: 0.53, action: "click" },
      ],
    });

    expect(proxySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "qwen/qwen-2.5-72b-instruct:free",
        proxyUrl: "https://custom-proxy.example",
      })
    );
    expect(res.type).toBe("single");
    expect(res.plannerSource).toBe("proxy");
    if (res.type === "single") {
      expect(res.result.elementIndex).toBe(9);
    }
  });

  it("returns multiple choices locally in offline local mode when ambiguous", async () => {
    const proxySpy = vi.fn();
    const res = await analyzePageForPointFlow({
      goal: "License services",
      pageContext: { title: "DMV", url: "https://dmv.example" },
      elements: SAMPLE_ELEMENTS,
      engineMode: "local",
      proxyFallback: proxySpy,
      rankCandidates: async (_goal, elems) => [
        { index: 1, element: elems[1]!, score: 0.57, action: "click" },
        { index: 2, element: elems[2]!, score: 0.54, action: "click" },
      ],
    });

    expect(proxySpy).not.toHaveBeenCalled();
    expect(res.type).toBe("multiple");
    if (res.type === "multiple") {
      expect(res.result.choices.map((c) => c.elementIndex)).toEqual([7, 9]);
    }
  });

  it("skips local SLM in proxy-only mode and calls proxy directly", async () => {
    const rankSpy = vi.fn();
    const proxySpy = vi.fn(async () => ({
      type: "completed" as const,
      plannerSource: "proxy" as const,
      result: { message: "Application submitted!" },
    }));

    const res = await analyzePageForPointFlow({
      goal: "Submit form",
      pageContext: { title: "Confirmation", url: "https://dmv.example/done" },
      elements: SAMPLE_ELEMENTS,
      engineMode: "proxy",
      geminiModel: "openai/gpt-4o-mini",
      rankCandidates: rankSpy,
      proxyFallback: proxySpy,
    });

    expect(rankSpy).not.toHaveBeenCalled();
    expect(proxySpy).toHaveBeenCalledTimes(1);
    expect(res.type).toBe("completed");
  });

  it("grounds proxy responses against candidate indices and counts API calls", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                role: "assistant",
                content: JSON.stringify({
                  type: "single",
                  result: {
                    elementIndex: 7,
                    instruction: 'Click "Apply for License"',
                    reason: "Matches license application",
                    confidence: 0.91,
                  },
                }),
              },
            },
          ],
        }),
      }))
    );

    const decision = await requestProxyNavigationDecision({
      model: "google/gemini-2.5-flash",
      proxyUrl: "https://pointwise-proxy.pointwise-api.workers.dev",
      goal: "Apply for license",
      pageContext: { title: "DMV", url: "https://dmv.example" },
      candidates: [
        {
          elementIndex: 7,
          tag: "button",
          type: "button",
          label: "Apply for License",
          inViewport: true,
          disabled: false,
          localScore: 0.55,
        },
      ],
    });

    expect(decision.type).toBe("single");
    if (decision.type === "single") {
      expect(decision.result.elementIndex).toBe(7);
      expect(decision.result.autoClick).toBe(true);
    }
  });

  it("saves and formats model & proxy settings cleanly", async () => {
    const store: Record<string, unknown> = {};
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: (_keys: string[], cb: (v: Record<string, unknown>) => void) => cb(store),
          set: (v: Record<string, unknown>, cb: () => void) => {
            Object.assign(store, v);
            cb();
          },
        },
      },
    });

    const saved = await saveExtensionSettings({
      engineMode: "proxy",
      geminiModel: "anthropic/claude-3.5-haiku",
      aiProxyUrl: "https://proxy.custom.dev",
    });
    expect(saved.engineMode).toBe("proxy");
    expect(saved.geminiModel).toBe("anthropic/claude-3.5-haiku");
    expect(saved.aiProxyUrl).toBe("https://proxy.custom.dev");
    expect(formatEngineSummary(saved)).toBe("Proxy · Claude 3.5 Haiku");

    const loaded = await loadExtensionSettings();
    expect(loaded).toEqual(saved);
  });
});

describe("PointFlow service worker content-script injection & auto-click", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("injects PointFlow content scripts when tab is not yet injected and relays SHOW_CHOICES & AUTO_CLICK", async () => {
    type MessageHandler = (
      message: Record<string, unknown>,
      sender: chrome.runtime.MessageSender,
      respond: (value: unknown) => void
    ) => unknown;

    let handler!: MessageHandler;
    let injected = false;
    const executeScript = vi.fn(async () => {
      injected = true;
    });
    const insertCSS = vi.fn(async () => undefined);
    const tabsSend = vi.fn(async (_tabId: number, msg: Record<string, unknown>) => {
      if (!injected) throw new Error("Receiving end does not exist");
      if (msg["type"] === "AUTO_CLICK") {
        return { success: false, blocked: true, reason: "Auto-click blocked on payment-related action" };
      }
      return { success: true };
    });

    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: (_k: unknown, cb: (v: Record<string, unknown>) => void) => cb({}),
          set: (_v: Record<string, unknown>, cb: () => void) => cb(),
        },
      },
      sidePanel: { setPanelBehavior: vi.fn().mockResolvedValue(undefined) },
      scripting: { executeScript, insertCSS },
      runtime: {
        onMessage: { addListener: (fn: MessageHandler) => { handler = fn; } },
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
        sendMessage: vi.fn().mockResolvedValue({}),
      },
      tabs: {
        query: async () => [{ id: 5, url: "https://portal.example", status: "complete", active: true }],
        sendMessage: tabsSend,
        onRemoved: { addListener: vi.fn() },
        onUpdated: { addListener: vi.fn() },
        onActivated: { addListener: vi.fn() },
      },
    });

    const send = (message: Record<string, unknown>, sender: chrome.runtime.MessageSender = {}) =>
      new Promise<Record<string, unknown>>((resolve) =>
        handler(message, sender, (val) => resolve(val as Record<string, unknown>))
      );

    await import("../background/service-worker.js");

    const startRes = await send({ action: "SET_GOAL", goal: "Pay bill" });
    expect(startRes["success"]).toBe(true);
    expect(insertCSS).toHaveBeenCalledWith({
      target: { tabId: 5 },
      files: ["content/content-styles.css"],
    });
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 5 },
      files: [
        "content/dom-extractor.js",
        "content/ad-detector.js",
        "content/element-highlighter.js",
        "content/pointer-overlay.js",
        "content/navigation-detector.js",
        "content/content-main.js",
      ],
    });

    const autoRes = await send({ action: "AUTO_CLICK", elementIndex: 2 });
    expect(autoRes["success"]).toBe(false);
    expect(autoRes["blocked"]).toBe(true);
  });

  it("hides proxy URL from GET_MODEL_SETTINGS and supports RECOMMEND_SITES + OPEN_SITE_FOR_GUIDANCE", async () => {
    type MessageHandler = (
      message: Record<string, unknown>,
      sender: chrome.runtime.MessageSender,
      respond: (value: unknown) => void
    ) => unknown;

    let handler!: MessageHandler;
    const tabsUpdate = vi.fn(async (tabId: number, props: { url: string }) => ({
      id: tabId,
      url: props.url,
      active: true,
    }));

    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: (_k: unknown, cb: (v: Record<string, unknown>) => void) => cb({}),
          set: (_v: unknown, cb: () => void) => cb(),
        },
      },
      sidePanel: { setPanelBehavior: vi.fn().mockResolvedValue(undefined) },
      scripting: { executeScript: vi.fn(), insertCSS: vi.fn() },
      runtime: {
        onMessage: { addListener: (fn: MessageHandler) => { handler = fn; } },
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
        sendMessage: vi.fn().mockResolvedValue({}),
      },
      tabs: {
        query: async () => [{ id: 8, url: "chrome://newtab", status: "complete", active: true }],
        get: async (id: number) => ({ id, url: "chrome://newtab", status: "complete", active: true }),
        update: tabsUpdate,
        sendMessage: vi.fn(),
        onRemoved: { addListener: vi.fn() },
        onUpdated: { addListener: vi.fn() },
        onActivated: { addListener: vi.fn() },
      },
    });

    const send = (message: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolve) =>
        handler(message, {}, (val) => resolve(val as Record<string, unknown>))
      );

    await import("../background/service-worker.js");

    const modelRes = await send({ type: "GET_MODEL_SETTINGS" });
    expect(modelRes["ok"]).toBe(true);
    const settingsObj = modelRes["settings"] as Record<string, unknown>;
    expect(settingsObj["aiProxyUrl"]).toBeUndefined();

    const openRes = await send({
      action: "OPEN_SITE_FOR_GUIDANCE",
      url: "https://mybmtc.karnataka.gov.in/",
      goal: "Apply for BMTC bus pass",
    });
    expect(openRes["success"]).toBe(true);
    expect(tabsUpdate).toHaveBeenCalledWith(8, {
      url: "https://mybmtc.karnataka.gov.in/",
      active: true,
    });
  });
});
