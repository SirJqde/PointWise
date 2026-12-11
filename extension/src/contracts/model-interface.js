export const REQUIRED_MODEL_METHODS = Object.freeze([
  "init",
  "assessQuery",
  "rankOfficialSites",
  "createActionPlan",
  "decideNextAction"
]);

export function assertModelProvider(provider) {
  if (!provider || typeof provider !== "object") {
    throw new Error("ModelProvider must be an object.");
  }
  if (!provider.id || typeof provider.id !== "string") {
    throw new Error("ModelProvider requires a string 'id'.");
  }
  if (provider.kind !== "remote" && provider.kind !== "local") {
    throw new Error("ModelProvider 'kind' must be 'remote' or 'local'.");
  }
  for (const method of REQUIRED_MODEL_METHODS) {
    if (typeof provider[method] !== "function") {
      throw new Error(`ModelProvider '${provider.id}' missing method '${method}()'.`);
    }
  }
  return provider;
}

export function normalizeAssessment(raw) {
  const questions = Array.isArray(raw?.questions)
    ? raw.questions.slice(0, 3).map((q, idx) => ({
        id: String(q?.id || `q_${idx + 1}`),
        prompt: String(q?.prompt || "Please provide more details."),
        options: Array.isArray(q?.options) ? q.options.map(String).slice(0, 6) : []
      }))
    : [];
  const sufficient = Boolean(raw?.sufficient) && questions.length === 0;
  return {
    sufficient,
    clarifiedContext: isPlainObject(raw?.clarifiedContext) ? raw.clarifiedContext : {},
    questions,
    siteQueryHint: typeof raw?.siteQueryHint === "string" ? raw.siteQueryHint : ""
  };
}

export function normalizeActionPlan(raw) {
  const steps = Array.isArray(raw?.steps)
    ? raw.steps.slice(0, 10).map((s, idx) => ({
        stepNumber: Number(s?.stepNumber) || idx + 1,
        title: String(s?.title || `Step ${idx + 1}`),
        description: String(s?.description || "")
      }))
    : [];
  return {
    title: String(raw?.title || "Guided Task Plan"),
    summary: String(raw?.summary || "Follow each highlighted step below."),
    steps
  };
}

export function normalizeDecision(raw, validTargetIds = new Set()) {
  const allowedStatuses = new Set(["guide", "recover", "complete", "uncertain"]);
  const allowedActions = new Set(["click", "input", "select", "navigate_back", "read"]);
  const status = allowedStatuses.has(raw?.status) ? raw.status : "uncertain";
  let targetId = typeof raw?.targetId === "string" && raw.targetId.trim() ? raw.targetId.trim() : null;
  if (targetId && validTargetIds.size > 0 && !validTargetIds.has(targetId)) {
    targetId = null;
  }
  const actionType = allowedActions.has(raw?.actionType) ? raw.actionType : "click";
  return {
    status: targetId || status === "complete" || status === "uncertain" ? status : "uncertain",
    targetId,
    actionType,
    instruction: String(raw?.instruction || "Inspect the highlighted option and proceed."),
    stepIndex: Number.isInteger(raw?.stepIndex) ? raw.stepIndex : undefined,
    reasoning: typeof raw?.reasoning === "string" ? raw.reasoning : ""
  };
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}
