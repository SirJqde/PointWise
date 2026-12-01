// ============================================================
// Tests — ai-planner.test.ts
// Verifies ranker feature parity, deterministic action classifier,
// offscreen ranker integration, p1-p2 confidence/ambiguity gates,
// localized templates (en/hi/kn/ta), and sensitivity pause gates.
// ============================================================

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeAndGroundSteps,
  runAiPlanner,
  type RankedCandidate,
} from "../lib/ai-planner.js";
import {
  buildSemanticText,
  classifyAction,
  computeElementFeatures,
  computePageCosineStats,
  dotProduct,
  keywordPrecision,
  scoreCandidate,
  type RankerWeights,
} from "../lib/ranker-features.js";
import type { ScrubbedSnapshot, SnapshotElement } from "../lib/types.js";

const SAMPLE_SNAPSHOT: ScrubbedSnapshot = {
  url: "https://mybmtc.karnataka.gov.in/51/student-pass/en",
  title: "BMTC Bus Pass",
  elements: [
    {
      selector: "#pass-type",
      role: "combobox",
      label: "Select Pass Type",
      tagName: "select",
      rect: { x: 100, y: 200, width: 220, height: 40 },
      visible: true,
      inViewport: true,
      disabled: false,
    },
    {
      selector: "#apply-btn",
      role: "button",
      label: "Apply Online",
      tagName: "button",
      rect: { x: 100, y: 260, width: 160, height: 42 },
      visible: true,
      inViewport: true,
      disabled: false,
    },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ranker-features & deterministic action classifier", () => {
  it("builds semantic text and computes features matching Python extractors", () => {
    const el: SnapshotElement = {
      selector: "#upload-id",
      role: "input",
      label: "Upload   Student ID",
      tagName: "input",
      inputType: "file",
      rect: { x: 10, y: 20, width: 100, height: 30 },
      visible: true,
      inViewport: true,
      disabled: false,
      hasFileInput: true,
    };

    expect(buildSemanticText(el)).toBe(
      "role=input tag=input type=file label=Upload Student ID"
    );
    const feats = computeElementFeatures(el, "upload my student id", 0.75);
    expect(feats[0]).toBeCloseTo(0.75, 5);
    expect(feats[1]).toBe(1); // in_viewport
    expect(feats[2]).toBe(0); // disabled
    expect(feats[3]).toBe(1); // has_file_input
    expect(feats[4]).toBe(0); // is_primary_control
    expect(feats[5]).toBeCloseTo(Math.log1p(3000), 4); // log_area
    expect(feats[6]).toBeCloseTo(1.0, 4); // keyword_overlap ("upload", "student", "id")

    const pageStats = computePageCosineStats([0.75, 0.25]);
    const pageFeats = computeElementFeatures(el, "upload my student id", 0.75, pageStats);
    expect(pageFeats[7]).toBeCloseTo(0.0, 5); // cos_diff_max
    expect(pageFeats[8]).toBeCloseTo(1.0, 4); // cos_zscore ((0.75 - 0.5) / 0.25)
    expect(keywordPrecision("upload student id", "Upload Student ID Extra Noise")).toBeCloseTo(0.6, 4);
    expect(pageFeats[9]).toBeCloseTo(1.0, 4); // keyword_precision
  });

  it("classifies actions deterministically across element types", () => {
    expect(
      classifyAction({
        selector: "#f",
        role: "input",
        label: "Doc",
        tagName: "input",
        inputType: "file",
        rect: { x: 0, y: 0, width: 10, height: 10 },
        visible: true,
        inViewport: true,
        disabled: false,
      })
    ).toBe("file-upload");

    expect(
      classifyAction({
        selector: "#off",
        role: "a",
        label: "Footer",
        tagName: "a",
        rect: { x: 0, y: 1200, width: 80, height: 20 },
        visible: true,
        inViewport: false,
        disabled: false,
      })
    ).toBe("scroll");

    expect(
      classifyAction({
        selector: "#q",
        role: "textbox",
        label: "Search",
        tagName: "input",
        inputType: "search",
        rect: { x: 0, y: 0, width: 120, height: 30 },
        visible: true,
        inViewport: true,
        disabled: false,
      })
    ).toBe("focus");

    expect(classifyAction(SAMPLE_SNAPSHOT.elements[1]!)).toBe("click");
  });

  it("scores candidates with StandardScaler + LogisticRegression and dotProduct", () => {
    const weights: RankerWeights = {
      model_id: "Xenova/all-MiniLM-L6-v2",
      query_prefix: "",
      passage_prefix: "",
      feature_names: ["cosine_sim", "in_viewport", "disabled", "has_file_input", "is_primary_control", "log_area", "keyword_overlap"],
      scaler_mean: [0.3, 0.5, 0, 0, 0.3, 5, 0.2],
      scaler_scale: [0.2, 0.5, 1, 1, 0.45, 2, 0.3],
      coef: [2.0, 0.5, -1.0, 0.2, 0.4, 0.1, 1.5],
      intercept: -0.2,
    };

    expect(dotProduct([0.6, 0.8], [0.6, 0.8])).toBeCloseTo(1.0, 5);
    const high = scoreCandidate([0.85, 1, 0, 0, 1, 8, 1.0], weights);
    const low = scoreCandidate([0.05, 0, 1, 0, 0, 2, 0.0], weights);
    expect(high).toBeGreaterThan(0.9);
    expect(low).toBeLessThan(0.1);
  });

  it("scores candidates with LightGBM tree ensembles", () => {
    const weights: RankerWeights = {
      model_id: "Xenova/bge-small-en-v1.5",
      pooling: "cls",
      model_type: "lightgbm",
      query_prefix: "Represent this sentence for searching relevant passages: ",
      passage_prefix: "",
      feature_names: ["cosine_sim", "in_viewport", "disabled", "has_file_input", "is_primary_control", "log_area", "keyword_overlap"],
      intercept: 0,
      trees: [
        [0, 0.5, -1.5, [1, 0.5, -0.5, 2.0]],
        [2, 0.5, 0.5, -2.0],
      ],
    };

    // cosine=0.8 > 0.5, in_viewport=1 > 0.5, disabled=0 <= 0.5 => z = 2.0 + 0.5 = 2.5 => > 0.9
    const high = scoreCandidate([0.8, 1, 0, 0, 1, 7, 0.5], weights);
    // cosine=0.2 <= 0.5, disabled=1 > 0.5 => z = -1.5 + -2.0 = -3.5 => < 0.05
    const low = scoreCandidate([0.2, 1, 1, 0, 0, 5, 0.0], weights);
    expect(high).toBeGreaterThan(0.9);
    expect(low).toBeLessThan(0.05);
  });
});

describe("normalizeAndGroundSteps", () => {
  it("keeps steps whose selectors exist in the snapshot and strips hallucinated ones", () => {
    const steps = normalizeAndGroundSteps(
      [
        {
          targetSelector: "#nonexistent-hallucinated-id",
          action: "click",
          hint: "Click fake button",
          sensitivityClass: "normal",
        },
        {
          targetSelector: "#apply-btn",
          action: "click",
          hint: "Click Apply Online to start your pass application.",
          sensitivityClass: "normal",
        },
      ],
      SAMPLE_SNAPSHOT.elements
    );

    expect(steps).toHaveLength(1);
    expect(steps[0]?.targetSelector).toBe("#apply-btn");
    expect(steps[0]?.fallbackLabel).toBe("Apply Online");
  });
});

describe("runAiPlanner — Offline ONNX Ranker & Guardrails", () => {
  it("returns rescan error without calling ranker when snapshot is empty", async () => {
    const rankSpy = vi.fn(async () => []);
    const plan = await runAiPlanner({
      taskGoal: "apply for a bus pass",
      guidePage: async () => ({ url: SAMPLE_SNAPSHOT.url, title: "Empty", elements: [] }),
      rankCandidates: rankSpy,
    });

    expect(rankSpy).not.toHaveBeenCalled();
    expect(plan.steps).toHaveLength(0);
    expect(plan.recovery).toBe("rescan");
  });

  it("maps top-ranked element to grounded Step with high confidence", async () => {
    const ranked: RankedCandidate[] = [
      { index: 1, element: SAMPLE_SNAPSHOT.elements[1]!, score: 0.91, action: "click" },
      { index: 0, element: SAMPLE_SNAPSHOT.elements[0]!, score: 0.35, action: "click" },
    ];

    const plan = await runAiPlanner({
      taskGoal: "apply for a student bus pass",
      pageUrl: SAMPLE_SNAPSHOT.url,
      guidePage: async () => SAMPLE_SNAPSHOT,
      rankCandidates: async () => ranked,
    });

    expect(plan.confidence).toBe("high");
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]?.targetSelector).toBe("#apply-btn");
    expect(plan.steps[0]?.action).toBe("click");
    expect(plan.steps[0]?.hint).toContain("Apply Online");
    expect(plan.reason).toContain("91%");
  });

  it("triggers clarifyingQuestion when top-2 candidates are ambiguous and contextProvided=false", async () => {
    const ranked: RankedCandidate[] = [
      { index: 0, element: SAMPLE_SNAPSHOT.elements[0]!, score: 0.64, action: "click" },
      { index: 1, element: SAMPLE_SNAPSHOT.elements[1]!, score: 0.61, action: "click" },
    ];

    const plan = await runAiPlanner({
      taskGoal: "bus pass",
      language: "hi",
      contextProvided: false,
      guidePage: async () => SAMPLE_SNAPSHOT,
      rankCandidates: async () => ranked,
    });

    expect(plan.needsContext).toBe(true);
    expect(plan.clarifyingQuestion).toContain("Select Pass Type");
    expect(plan.clarifyingQuestion).toContain("Apply Online");
    expect(plan.steps).toHaveLength(0);
  });

  it("skips clarifyingQuestion and returns localized lost guidance when contextProvided=true", async () => {
    const ranked: RankedCandidate[] = [
      { index: 0, element: SAMPLE_SNAPSHOT.elements[0]!, score: 0.64, action: "click" },
      { index: 1, element: SAMPLE_SNAPSHOT.elements[1]!, score: 0.61, action: "click" },
    ];

    const plan = await runAiPlanner({
      taskGoal: "bus pass",
      language: "kn",
      lost: true,
      contextProvided: true,
      pageUrl: SAMPLE_SNAPSHOT.url,
      guidePage: async () => SAMPLE_SNAPSHOT,
      rankCandidates: async () => ranked,
    });

    expect(plan.needsContext).toBeUndefined();
    expect(plan.steps).toHaveLength(1);
    expect(plan.confidence).toBe("low");
    expect(plan.reason).toContain("https://mybmtc.karnataka.gov.in");
  });

  it("preserves sensitivity pause gate on sensitive elements", async () => {
    const payEl: SnapshotElement = {
      selector: "#pay-now",
      role: "button",
      label: "Pay Now with Card",
      tagName: "button",
      rect: { x: 100, y: 300, width: 140, height: 40 },
      visible: true,
      inViewport: true,
      disabled: false,
    };

    const plan = await runAiPlanner({
      taskGoal: "complete booking payment",
      guidePage: async () => ({ url: "https://example.com/pay", title: "Checkout", elements: [payEl] }),
      rankCandidates: async () => [{ index: 0, element: payEl, score: 0.88, action: "click" }],
    });

    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]?.sensitivityClass).toBe("payment");
    expect(plan.steps[0]?.action).toBe("pause");
  });

  it("creates offscreen document and sends RANK_ELEMENTS when rankCandidates override is omitted", async () => {
    const hasDocument = vi.fn(async () => false);
    const createDocument = vi.fn(async () => undefined);
    const sendMessage = vi.fn(async () => ({
      ok: true,
      ranked: [
        { index: 1, element: SAMPLE_SNAPSHOT.elements[1]!, score: 0.82, action: "click" },
      ],
    }));

    vi.stubGlobal("chrome", {
      offscreen: { hasDocument, createDocument },
      runtime: { sendMessage },
    });

    const plan = await runAiPlanner({
      taskGoal: "apply online",
      language: "ta",
      guidePage: async () => SAMPLE_SNAPSHOT,
    });

    expect(hasDocument).toHaveBeenCalledTimes(1);
    expect(createDocument).toHaveBeenCalledWith(
      expect.objectContaining({ url: "offscreen.html" })
    );
    expect(sendMessage).toHaveBeenCalledWith({
      type: "RANK_ELEMENTS",
      taskGoal: "apply online",
      elements: SAMPLE_SNAPSHOT.elements,
    });
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]?.targetSelector).toBe("#apply-btn");
    expect(plan.reason).toContain("82%");
  });

  it("skips Gemini API completely when local ranker is confident", async () => {
    const geminiSpy = vi.fn();
    const plan = await runAiPlanner({
      taskGoal: "apply online",
      enableGeminiFallback: true,
      geminiFallback: geminiSpy,
      guidePage: async () => SAMPLE_SNAPSHOT,
      rankCandidates: async () => [
        { index: 1, element: SAMPLE_SNAPSHOT.elements[1]!, score: 0.91, action: "click" },
        { index: 0, element: SAMPLE_SNAPSHOT.elements[0]!, score: 0.35, action: "click" },
      ],
    });

    expect(geminiSpy).not.toHaveBeenCalled();
    expect(plan.plannerSource).toBe("local");
    expect(plan.steps[0]?.targetSelector).toBe("#apply-btn");
  });

  it("escalates to Gemini only on low confidence via proxy with zero client key and grounds elements", async () => {
    const payEl: SnapshotElement = {
      selector: "#pay-submit",
      role: "button",
      label: "Pay Now Fee",
      tagName: "button",
      rect: { x: 100, y: 300, width: 140, height: 40 },
      visible: true,
      inViewport: true,
      disabled: false,
    };
    const snap = { url: "https://example.test/checkout", title: "Fee Checkout", elements: [...SAMPLE_SNAPSHOT.elements, payEl] };
    const geminiMock = vi.fn(async () => ({
      status: "selected" as const,
      elementIndex: 2,
      reason: "Selected fee payment button",
    }));

    const plan = await runAiPlanner({
      taskGoal: "finish payment",
      enableGeminiFallback: true,
      geminiFallback: geminiMock,
      guidePage: async () => snap,
      rankCandidates: async () => [
        { index: 0, element: snap.elements[0]!, score: 0.21, action: "click" },
        { index: 2, element: snap.elements[2]!, score: 0.19, action: "click" },
      ],
    });

    expect(geminiMock).toHaveBeenCalledTimes(1);
    expect(plan.plannerSource).toBe("gemini-fallback");
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]?.targetSelector).toBe("#pay-submit");
    expect(plan.steps[0]?.sensitivityClass).toBe("payment");
    expect(plan.steps[0]?.action).toBe("pause");
  });

  it("routes Gemini fallback exclusively through AI_PROXY_URL without client keys", async () => {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      expect(input).toBe("https://pointwise-proxy.pointwise-api.workers.dev");
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers["Authorization"]).toBeUndefined();
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { model?: string; payload?: unknown };
      expect(parsed.model).toBe("google/gemini-2.5-flash");
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                role: "assistant",
                content: JSON.stringify({
                  status: "selected",
                  elementIndex: 1,
                  reason: "Selected Apply button via proxy",
                }),
              },
            },
          ],
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const plan = await runAiPlanner({
      taskGoal: "submit form",
      enableGeminiFallback: true,
      guidePage: async () => SAMPLE_SNAPSHOT,
      rankCandidates: async () => [
        { index: 0, element: SAMPLE_SNAPSHOT.elements[0]!, score: 0.18, action: "click" },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(plan.plannerSource).toBe("gemini-fallback");
    expect(plan.steps[0]?.targetSelector).toBe("#apply-btn");
  });

  it("builds multi-step ordered workflow plan for aligned form controls", async () => {
    const nameInput: SnapshotElement = {
      selector: "#full-name",
      role: "textbox",
      label: "Full Name",
      context: "Applicant Details",
      tagName: "input",
      inputType: "text",
      rect: { x: 100, y: 120, width: 200, height: 34 },
      visible: true,
      inViewport: true,
      disabled: false,
    };
    const snap = {
      url: "https://example.test/form",
      title: "Student Pass Application",
      elements: [nameInput, SAMPLE_SNAPSHOT.elements[1]!, SAMPLE_SNAPSHOT.elements[0]!],
    };

    const plan = await runAiPlanner({
      taskGoal: "fill name and apply online",
      guidePage: async () => snap,
      rankCandidates: async () => [
        { index: 0, element: nameInput, score: 0.89, action: "focus" },
        { index: 1, element: SAMPLE_SNAPSHOT.elements[1]!, score: 0.72, action: "click" },
        { index: 2, element: SAMPLE_SNAPSHOT.elements[0]!, score: 0.3, action: "focus" },
      ],
    });

    expect(plan.confidence).toBe("high");
    expect(plan.steps).toHaveLength(2);
    expect(plan.steps[0]?.targetSelector).toBe("#full-name");
    expect(plan.steps[0]?.hint).toContain("Applicant Details");
    expect(plan.steps[1]?.targetSelector).toBe("#apply-btn");
  });

  it("rejects out-of-bounds or cannot_answer Gemini fallback responses without hallucinating", async () => {
    const invalidIdxPlan = await runAiPlanner({
      taskGoal: "do something obscure",
      enableGeminiFallback: true,
      geminiFallback: async () => ({
        status: "selected",
        elementIndex: 999,
        reason: "Hallucinated index",
      }),
      guidePage: async () => SAMPLE_SNAPSHOT,
      rankCandidates: async () => [
        { index: 0, element: SAMPLE_SNAPSHOT.elements[0]!, score: 0.15, action: "click" },
      ],
    });

    expect(invalidIdxPlan.steps).toHaveLength(0);
    expect(invalidIdxPlan.recovery).toBe("rescan");

    const cannotPlan = await runAiPlanner({
      taskGoal: "impossible action",
      enableGeminiFallback: true,
      geminiFallback: async () => ({
        status: "cannot_answer",
        reason: "No matching control on page",
      }),
      guidePage: async () => SAMPLE_SNAPSHOT,
      rankCandidates: async () => [
        { index: 0, element: SAMPLE_SNAPSHOT.elements[0]!, score: 0.18, action: "click" },
      ],
    });

    expect(cannotPlan.steps).toHaveLength(0);
    expect(cannotPlan.plannerSource).toBe("gemini-fallback");
    expect(cannotPlan.recovery).toBe("rescan");
  });
});
