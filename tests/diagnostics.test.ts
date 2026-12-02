// ============================================================
// Tests — diagnostics.test.ts
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PointFlowAnalysisResult } from "../lib/types.js";

const plannerMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/ai-planner.js", () => ({
  analyzePageForPointFlow: plannerMock,
}));

describe("diagnostics helpers and recorders", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("formats durations, MB memory, and storage sizes accurately", async () => {
    const { formatDuration, formatBytesMb, formatStorageSize } = await import(
      "../lib/diagnostics.js"
    );

    expect(formatDuration(-500)).toBe("00:00");
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(65_000)).toBe("01:05");
    expect(formatDuration(3_661_000)).toBe("1:01:01");

    expect(formatBytesMb(0)).toBe("0.0 MB");
    expect(formatBytesMb(1024)).toBe("< 0.1 MB");
    expect(formatBytesMb(15.25 * 1024 * 1024)).toBe("15.3 MB");

    expect(formatStorageSize(null)).toBe("—");
    expect(formatStorageSize(512)).toBe("512 B");
    expect(formatStorageSize(2560)).toBe("2.5 KB");
    expect(formatStorageSize(2.5 * 1024 * 1024)).toBe("2.50 MB");
  });

  it("reads performance.memory safely and deduplicates renderer + offscreen heaps", async () => {
    const { readMemorySample, computeCombinedRam } = await import("../lib/diagnostics.js");

    expect(readMemorySample({})).toBeNull();
    const uiMem = readMemorySample({
      memory: {
        usedJSHeapSize: 12_000_000,
        totalJSHeapSize: 16_000_000,
        jsHeapSizeLimit: 4_000_000_000,
      },
    });
    const offscreenMem = readMemorySample({
      memory: {
        usedJSHeapSize: 18_000_000,
        totalJSHeapSize: 24_000_000,
        jsHeapSizeLimit: 4_000_000_000,
      },
    });
    const swMem = readMemorySample({
      memory: {
        usedJSHeapSize: 5_000_000,
        totalJSHeapSize: 8_000_000,
        jsHeapSizeLimit: 4_000_000_000,
      },
    });

    expect(uiMem?.usedBytes).toBe(12_000_000);
    expect(computeCombinedRam(null, null, null)).toEqual({
      totalBytes: null,
      rendererBytes: null,
      swBytes: null,
    });
    expect(computeCombinedRam(uiMem, swMem, offscreenMem)).toEqual({
      totalBytes: 23_000_000,
      rendererBytes: 18_000_000,
      swBytes: 5_000_000,
    });
  });

  it("serializes concurrent trackedFetch, SLM, plan, and step updates without losing counts", async () => {
    const store: Record<string, unknown> = {};
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: (key: string, cb: (items: Record<string, unknown>) => void) =>
            setTimeout(() => cb({ [key]: structuredClone(store[key]) }), 0),
          set: (val: Record<string, unknown>, cb: () => void) =>
            setTimeout(() => {
              Object.assign(store, structuredClone(val));
              cb();
            }, 0),
        },
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("fail-http")) return { ok: false, status: 500 };
        if (url.includes("throw-net")) throw new Error("Network failure");
        return { ok: true, status: 200 };
      })
    );

    const {
      trackedFetch,
      recordSlmInference,
      recordPlanOutcome,
      recordStepCompleted,
      loadDiagnosticsState,
      resetDiagnosticsState,
    } = await import("../lib/diagnostics.js");

    await Promise.all([
      trackedFetch("gemini", "https://proxy.example/gemini"),
      trackedFetch("search", "https://search.example/q"),
      trackedFetch("trust", "https://trust.example/fail-http"),
      trackedFetch("trust", "https://trust.example/throw-net").catch(() => null),
    ]);

    await Promise.all([
      recordSlmInference({ kind: "rank", durationMs: 42, elementsCount: 18, crossEncoderUsed: true }),
      recordSlmInference({ kind: "embed", durationMs: 18 }),
      recordPlanOutcome(
        { source: "local", resultType: "single", confidence: "high" },
        55
      ),
      recordPlanOutcome({
        source: "proxy",
        resultType: "single",
        confidence: "medium",
      }),
      recordStepCompleted(2),
    ]);

    const state = await loadDiagnosticsState();
    expect(state.apiCalls.total).toBe(4);
    expect(state.apiCalls.gemini).toBe(1);
    expect(state.apiCalls.search).toBe(1);
    expect(state.apiCalls.trust).toBe(2);
    expect(state.apiCalls.failed).toBe(2);

    expect(state.slm.inferences).toBe(2);
    expect(state.slm.rankRuns).toBe(1);
    expect(state.slm.embedRuns).toBe(1);
    expect(state.slm.totalInferenceMs).toBe(60);
    expect(state.slm.lastInferenceMs).toBe(18);
    expect(state.slm.elementsRanked).toBe(18);
    expect(state.slm.crossEncoderRuns).toBe(1);

    expect(state.plans.total).toBe(2);
    expect(state.plans.local).toBe(1);
    expect(state.plans.geminiFallback).toBe(1);
    expect(state.plans.stepsCompleted).toBe(2);

    const reset = await resetDiagnosticsState();
    expect(reset.apiCalls.total).toBe(0);
    expect(reset.slm.inferences).toBe(0);
    expect(reset.plans.total).toBe(0);
  });
});

describe("service-worker diagnostics integration", () => {
  beforeEach(() => {
    vi.resetModules();
    plannerMock.mockReset().mockResolvedValue({
      type: "single",
      plannerSource: "local",
      result: {
        elementIndex: 0,
        instruction: 'Click "Submit" to continue',
        reason: "Local SLM match",
        confidence: 0.88,
        autoClick: true,
      },
    } satisfies PointFlowAnalysisResult);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("tracks PointFlow session timer, SLM/proxy plans, steps, offscreen heap, and reset", async () => {
    type MessageHandler = (
      message: Record<string, unknown>,
      sender: chrome.runtime.MessageSender,
      respond: (value: unknown) => void
    ) => unknown;

    const localStore: Record<string, unknown> = {};
    let handler!: MessageHandler;
    const tabUrl = "https://example.test/form";

    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: (key: string | string[], cb: (items: Record<string, unknown>) => void) => {
            if (Array.isArray(key)) {
              const out: Record<string, unknown> = {};
              for (const k of key) out[k] = structuredClone(localStore[k]);
              cb(out);
            } else {
              cb({ [key]: structuredClone(localStore[key]) });
            }
          },
          set: (val: Record<string, unknown>, cb: () => void) => {
            Object.assign(localStore, structuredClone(val));
            cb();
          },
          getBytesInUse: async () => 1024,
        },
        session: {
          getBytesInUse: async () => 256,
        },
      },
      offscreen: {
        hasDocument: vi.fn(async () => true),
      },
      sidePanel: {
        setPanelBehavior: vi.fn().mockResolvedValue(undefined),
      },
      runtime: {
        onMessage: { addListener: (fn: MessageHandler) => { handler = fn; } },
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
        sendMessage: vi.fn(async (msg: Record<string, unknown>) => {
          if (msg["type"] === "GET_OFFSCREEN_DIAGNOSTICS") {
            return {
              ok: true,
              active: true,
              extractorLoaded: true,
              crossEncoderLoaded: true,
              inferenceCount: 2,
              avgInferenceMs: 39,
              lastInferenceMs: 37,
              memory: {
                usedBytes: 20_000_000,
                totalBytes: 28_000_000,
                limitBytes: 4_000_000_000,
              },
            };
          }
          return { ok: true };
        }),
      },
      tabs: {
        query: async () => [{ id: 1, url: tabUrl, status: "complete", active: true }],
        sendMessage: vi.fn(async () => ({ success: true })),
        onRemoved: { addListener: vi.fn() },
        onUpdated: { addListener: vi.fn() },
        onActivated: { addListener: vi.fn() },
      },
    });

    const send = (message: Record<string, unknown>, sender: chrome.runtime.MessageSender = {}) =>
      new Promise<unknown>((resolve) => handler(message, sender, resolve));

    await import("../background/service-worker.js");

    expect(handler({ type: "GET_OFFSCREEN_DIAGNOSTICS" }, {}, vi.fn())).toBe(false);

    await send({ action: "SET_GOAL", goal: "Submit form" });
    await send(
      {
        type: "ANALYZE_PAGE",
        goal: "Submit form",
        pageContext: { url: tabUrl, title: "Form" },
        elements: [{ index: 0, tag: "button", text: "Submit", isVisible: true, isEnabled: true }],
      },
      { tab: { id: 1, url: tabUrl } as chrome.tabs.Tab }
    );
    await send(
      { type: "USER_CLICKED", elementIndex: 0, elementInfo: { text: "Submit", tagName: "button" } },
      { tab: { id: 1, url: tabUrl } as chrome.tabs.Tab }
    );

    const diagReply = (await send({ type: "GET_DIAGNOSTICS" })) as {
      ok: boolean;
      snapshot: {
        sessionOn: boolean;
        sessionCreatedAt: number | null;
        sessionGuiding: boolean;
        offscreen: { active: boolean; extractorLoaded: boolean; inferenceCount: number };
        storageBytes: { local: number | null; session: number | null };
        state: { plans: { local: number; stepsCompleted: number } };
      };
    };

    expect(diagReply.ok).toBe(true);
    expect(diagReply.snapshot.sessionOn).toBe(true);
    expect(diagReply.snapshot.sessionCreatedAt).toBeTypeOf("number");
    expect(diagReply.snapshot.sessionGuiding).toBe(true);
    expect(diagReply.snapshot.offscreen.active).toBe(true);
    expect(diagReply.snapshot.offscreen.inferenceCount).toBe(2);
    expect(diagReply.snapshot.storageBytes).toEqual({ local: 1024, session: 256 });
    expect(diagReply.snapshot.state.plans.local).toBe(1);
    expect(diagReply.snapshot.state.plans.stepsCompleted).toBe(1);

    await send({ action: "STOP_NAVIGATION" });
    const afterStop = (await send({ type: "GET_DIAGNOSTICS" })) as {
      ok: boolean;
      snapshot: { sessionOn: boolean; state: { lastSessionDurationMs?: number } };
    };
    expect(afterStop.snapshot.sessionOn).toBe(false);
    expect(afterStop.snapshot.state.lastSessionDurationMs).toBeTypeOf("number");

    const resetReply = (await send({ type: "RESET_DIAGNOSTICS" })) as {
      ok: boolean;
      snapshot: { state: { plans: { local: number; stepsCompleted: number } } };
    };
    expect(resetReply.ok).toBe(true);
    expect(resetReply.snapshot.state.plans.local).toBe(0);
    expect(resetReply.snapshot.state.plans.stepsCompleted).toBe(0);
  });
});
