import assert from "node:assert/strict";
import test from "node:test";
import { assertModelProvider } from "../extension/src/contracts/model-interface.js";
import { createModelProvider } from "../extension/src/model/model-registry.js";

test("GeminiModelAdapter calls Gemini endpoint and normalizes decisions against valid DOM IDs", async () => {
  let capturedRequest = null;
  const mockFetch = async (url, init) => {
    capturedRequest = { url, init };
    return {
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    status: "guide",
                    targetId: "pw-1",
                    actionType: "click",
                    instruction: "Click Apply Now to start."
                  })
                }
              ]
            }
          }
        ]
      })
    };
  };

  const provider = await createModelProvider(
    { provider: "gemini", geminiApiKey: "test-key", modelName: "gemini-3.8-flash" },
    { fetchImpl: mockFetch }
  );
  assertModelProvider(provider);

  const decision = await provider.decideNextAction({
    query: "apply bus pass",
    context: {},
    plan: { title: "Plan", summary: "Summary", steps: [{ stepNumber: 1, title: "Open", description: "Click" }] },
    currentStepIndex: 0,
    filteredDom: {
      url: "https://sevasindhu.karnataka.gov.in/",
      title: "Seva Sindhu",
      headings: [],
      breadcrumbs: [],
      elements: [{ id: "pw-1", tag: "button", label: "Apply Now" }]
    },
    history: []
  });

  assert.equal(capturedRequest.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent");
  assert.equal(capturedRequest.init.headers["x-goog-api-key"], "test-key");
  assert.equal(decision.status, "guide");
  assert.equal(decision.targetId, "pw-1");

  const invalidIdFetch = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ status: "guide", targetId: "pw-999", actionType: "click", instruction: "Ghost" }) }] } }]
    })
  });
  const strictProvider = await createModelProvider(
    { provider: "gemini", geminiApiKey: "test-key" },
    { fetchImpl: invalidIdFetch }
  );
  const sanitized = await strictProvider.decideNextAction({
    query: "apply",
    context: {},
    plan: { title: "P", summary: "S", steps: [] },
    currentStepIndex: 0,
    filteredDom: { url: "", title: "", headings: [], breadcrumbs: [], elements: [{ id: "pw-1", tag: "button", label: "Apply" }] },
    history: []
  });
  assert.equal(sanitized.targetId, null);
  assert.equal(sanitized.status, "uncertain");
});

test("LocalSlmAdapter implements the exact ModelProvider contract via slmRunner", async () => {
  const provider = await createModelProvider({
    provider: "slm-local",
    modelName: "qwen-2.5-3b-int4",
    slmRunner: async ({ task }) => {
      if (task === "assess_query") {
        return { sufficient: false, clarifiedContext: {}, questions: [{ id: "state", prompt: "Which state?" }] };
      }
      return { title: "SLM Plan", summary: "Steps", steps: [{ stepNumber: 1, title: "Step 1", description: "Go" }] };
    }
  });
  assertModelProvider(provider);
  assert.equal(provider.kind, "local");

  const assess = await provider.assessQuery({ query: "pension", mode: "search_site", context: {} });
  assert.equal(assess.sufficient, false);
  assert.equal(assess.questions[0].id, "state");
});

test("GroqModelAdapter calls Groq OpenAI-compatible endpoint and validates DOM target IDs", async () => {
  let capturedRequest = null;
  const mockFetch = async (url, init) => {
    capturedRequest = { url, init, parsedBody: JSON.parse(init.body) };
    return {
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                status: "guide",
                targetId: "pw-1",
                actionType: "click",
                instruction: "Click Apply Now to begin."
              })
            }
          }
        ]
      })
    };
  };

  const provider = await createModelProvider(
    { provider: "groq", groqApiKey: "gsk_test_key", modelName: "llama-3.3-70b-versatile" },
    { fetchImpl: mockFetch }
  );
  assertModelProvider(provider);
  assert.equal(provider.id, "groq");

  const decision = await provider.decideNextAction({
    query: "apply bus pass",
    context: {},
    plan: { title: "Plan", summary: "Summary", steps: [{ stepNumber: 1, title: "Open", description: "Click" }] },
    currentStepIndex: 0,
    filteredDom: {
      url: "https://sevasindhuservices.karnataka.gov.in/",
      title: "Seva Sindhu",
      headings: [],
      breadcrumbs: [],
      elements: [{ id: "pw-1", tag: "button", label: "Apply Now" }]
    },
    history: []
  });

  assert.equal(capturedRequest.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(capturedRequest.init.headers.Authorization, "Bearer gsk_test_key");
  assert.equal(capturedRequest.parsedBody.model, "llama-3.3-70b-versatile");
  assert.deepEqual(capturedRequest.parsedBody.response_format, { type: "json_object" });
  assert.equal(decision.status, "guide");
  assert.equal(decision.targetId, "pw-1");
});

