// ============================================================
// Tests — ai-planner.test.ts
// Verifies AI-only `guide_page` tool invocation, strict
// selector grounding (no hallucinations), and context prompts.
// ============================================================

import { describe, it, expect, vi, afterEach } from "vitest";
import { normalizeAndGroundSteps, runAiPlanner } from "../lib/ai-planner.js";
import { GEMINI_PROXY_URL } from "../lib/gemini-client.js";
import type { ScrubbedSnapshot } from "../lib/types.js";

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

describe("runAiPlanner — AI-only guidePage & grounding", () => {
  it("routes requests through the backend proxy without needing a stored API key", async () => {
    const guidePageSpy = vi.fn(async () => SAMPLE_SNAPSHOT);
    let callCount = 0;

    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      callCount++;
      if (callCount === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: "guide_page",
                        args: { reason: "Inspect page elements" },
                      },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      sufficient: true,
                      steps: [
                        {
                          targetSelector: "#apply-btn",
                          action: "click",
                          hint: "Click Apply Online.",
                          sensitivityClass: "normal",
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const plan = await runAiPlanner({
      taskGoal: "apply for a student bmtc bus pass",
      pageUrl: SAMPLE_SNAPSHOT.url,
      guidePage: guidePageSpy,
    });

    expect(fetchMock).toHaveBeenCalled();
    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall?.[0]).toBe(GEMINI_PROXY_URL);
    const body = JSON.parse(String(firstCall?.[1]?.body)) as { model: string; payload: unknown };
    expect(body.model).toBe("gemini-2.5-flash");
    expect(body.payload).toBeTruthy();
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]?.targetSelector).toBe("#apply-btn");
  });

  it("does not hallucinate local steps or call guidePage when the proxy fails", async () => {
    const guidePageSpy = vi.fn(async () => SAMPLE_SNAPSHOT);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 500,
        text: async () => "Server misconfigured: missing GEMINI_API_KEY",
      }))
    );

    const plan = await runAiPlanner({
      taskGoal: "apply for a bmtc bus pass",
      guidePage: guidePageSpy,
    });

    expect(guidePageSpy).not.toHaveBeenCalled();
    expect(plan.steps).toHaveLength(0);
    expect(plan.error).toBeTruthy();
    expect(plan.recovery).toBe("retry");
    expect(JSON.stringify(plan)).not.toContain("Local match");
  });

  it("calls guidePage when AI invokes guide_page tool, then returns strictly grounded steps", async () => {
    const guidePageSpy = vi.fn(async () => SAMPLE_SNAPSHOT);
    let callCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        callCount++;
        if (callCount === 1) {
          // Turn 1: AI invokes guide_page tool to get page context
          return {
            ok: true,
            status: 200,
            json: async () => ({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        functionCall: {
                          name: "guide_page",
                          args: { reason: "Inspect available pass options on page" },
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          };
        }

        // Turn 2: AI returns grounded plan (with one hallucinated selector that should be filtered out)
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        sufficient: true,
                        steps: [
                          {
                            targetSelector: "#pass-type",
                            action: "click",
                            hint: "Choose Student Pass from the dropdown.",
                            sensitivityClass: "normal",
                          },
                          {
                            targetSelector: "#fake-button",
                            action: "click",
                            hint: "Hallucinated button",
                            sensitivityClass: "normal",
                          },
                          {
                            targetSelector: "#apply-btn",
                            action: "click",
                            hint: "Click Apply Online to continue.",
                            sensitivityClass: "normal",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        };
      })
    );

    const plan = await runAiPlanner({
      taskGoal: "apply for a student bmtc bus pass",
      pageUrl: SAMPLE_SNAPSHOT.url,
      apiKeyOverride: "AIzaFakeKey123",
      guidePage: guidePageSpy,
    });

    expect(guidePageSpy).toHaveBeenCalledTimes(1);
    expect(plan.steps).toHaveLength(2);
    expect(plan.steps.map((s) => s.targetSelector)).toEqual(["#pass-type", "#apply-btn"]);
  });

  it("returns clarifyingQuestion when AI marks sufficient=false after inspecting page", async () => {
    const guidePageSpy = vi.fn(async () => SAMPLE_SNAPSHOT);
    let callCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        callCount++;
        if (callCount === 1) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        functionCall: {
                          name: "guide_page",
                          args: { reason: "Check pass categories on page" },
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        sufficient: false,
                        clarifyingQuestion: "Are you applying for a Student Pass or Monthly Pass?",
                        steps: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        };
      })
    );

    const plan = await runAiPlanner({
      taskGoal: "apply for a bmtc bus pass",
      pageUrl: SAMPLE_SNAPSHOT.url,
      apiKeyOverride: "AIzaFakeKey123",
      guidePage: guidePageSpy,
    });

    expect(guidePageSpy).toHaveBeenCalledTimes(1);
    expect(plan.needsContext).toBe(true);
    expect(plan.clarifyingQuestion).toContain("Student Pass");
    expect(plan.steps).toHaveLength(0);
  });

  it("returns clean error instead of hallucinating if Gemini API fails", async () => {
    const guidePageSpy = vi.fn(async () => SAMPLE_SNAPSHOT);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 403,
        text: async () => "Invalid API key",
      }))
    );

    const plan = await runAiPlanner({
      taskGoal: "apply for a bmtc bus pass",
      apiKeyOverride: "bad-key",
      guidePage: guidePageSpy,
    });

    expect(plan.steps).toHaveLength(0);
    expect(plan.error).toContain("API key");
    expect(plan.recovery).toBe("api-key");
  });

  it("offers retry guidance when Gemini rate-limits the request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Upstream error detail", { status: 429 })));
    const plan = await runAiPlanner({
      taskGoal: "Test a page",
      apiKeyOverride: "test-key",
      guidePage: vi.fn(async () => SAMPLE_SNAPSHOT),
    });
    expect(plan.steps).toHaveLength(0);
    expect(plan.error).toContain("request limit");
    expect(plan.error).not.toContain("Upstream error detail");
    expect(plan.recovery).toBe("retry");
  });
});
