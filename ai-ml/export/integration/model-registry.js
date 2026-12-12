import { assertModelProvider, normalizeAssessment, normalizeActionPlan, normalizeDecision }
  from "../contracts/model-interface.js";

const REQUEST = "pw:gemma-webgpu:infer";
let pendingHost;

async function invoke(task, input) {
  if (!chrome.offscreen?.hasDocument) throw new Error("Chrome offscreen documents are required for local Gemma.");
  pendingHost ??= (async () => {
    if (!(await chrome.offscreen.hasDocument())) {
      await chrome.offscreen.createDocument({
        url: "src/offscreen/slm-host.html", reasons: ["WORKERS"],
        justification: "Keep the local Gemma WebGPU session available across PointWise model requests."
      });
    }
  })().finally(() => { pendingHost = undefined; });
  await pendingHost;
  let result;
  try { result = await chrome.runtime.sendMessage({ type: REQUEST, task, input }); }
  catch (error) { throw new Error("PointWise could not reach the local Gemma host.", { cause: error }); }
  if (!result?.ok) throw new Error(result?.error || "Local Gemma returned no decision.");
  return result.decision;
}

export async function createModelProvider(settings = {}) {
  if (settings.provider !== "slm-local") throw new Error("Select Local SLM in Settings to enable PointWise Gemma.");
  return assertModelProvider({
    id: "slm-local",
    kind: "local",
    async init() {},
    async assessQuery(input) { return normalizeAssessment(await invoke("assess_query", input)); },
    async rankOfficialSites(input) { return (await invoke("rank_sites", input)).rankings; },
    async createActionPlan(input) { return normalizeActionPlan(await invoke("action_plan", input)); },
    async decideNextAction(input) {
      const decision = await invoke("next_action", input);
      return normalizeDecision(decision, new Set(input.filteredDom.elements.map(element => element.id)));
    }
  });
}

export function listRegisteredProviders() { return ["slm-local"]; }
