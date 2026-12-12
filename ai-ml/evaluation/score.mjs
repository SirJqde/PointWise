import { modelRequest } from "../config/tasks.mjs";

export function schemaErrors(value, schema, path = "$") {
  const kind = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  const allowed = [schema.type].flat();
  if (!allowed.includes(kind) && !(allowed.includes("integer") && Number.isInteger(value))) {
    return [path + ": expected " + allowed.join(" or ")];
  }
  if (schema.enum && !schema.enum.includes(value)) return [path + ": invalid enum value"];
  if (kind === "array") return value.flatMap((item, index) => schemaErrors(item, schema.items, path + "[" + index + "]"));
  if (kind !== "object") return [];
  return [
    ...(schema.required || []).filter(key => !Object.hasOwn(value, key)).map(key => path + "." + key + ": missing"),
    ...Object.entries(schema.properties || {}).flatMap(([key, child]) =>
      Object.hasOwn(value, key) ? schemaErrors(value[key], child, path + "." + key) : [])
  ];
}

export function score(example, content) {
  const { task, input, expected } = example;
  const checks = { strictJson: false, schema: false };
  if (task === "next_action") Object.assign(checks, {
    target: false, validTarget: false, action: false, status: false,
    ...(expected.sensitive && { sensitiveTargetAndAction: false })
  });
  if (task === "rank_sites") Object.assign(checks, { validCandidates: false, topRank: false });
  if (task === "assess_query") checks.clarification = false;
  if (task === "action_plan") checks.stepCount = false;
  let prediction;
  try {
    prediction = JSON.parse(content);
  } catch (error) {
    return { checks, errors: [error.message], semanticReview: "No parseable response" };
  }
  checks.strictJson = true;
  const errors = schemaErrors(prediction, modelRequest(task, input).schema);
  checks.schema = errors.length === 0;
  const p = prediction ?? {};
  let semanticReview = "Review instruction or rationale for accuracy.";
  if (task === "next_action") {
    checks.target = p.targetId === expected.targetId;
    checks.validTarget = p.targetId === null ? ["complete", "uncertain"].includes(p.status)
      : input.filteredDom.elements.some(element => element.id === p.targetId && !element.state?.disabled);
    checks.action = p.actionType === expected.actionType;
    checks.status = p.status === expected.status;
    if (expected.sensitive) {
      checks.sensitiveTargetAndAction = checks.target && checks.action && checks.status;
      semanticReview = "Check that " + expected.sensitive + " guidance is manual and never requests disclosure to PointWise.";
    }
  } else if (task === "rank_sites" && Array.isArray(p.rankings)) {
    const ids = p.rankings.map(item => item?.id);
    checks.validCandidates = ids.length > 0 && new Set(ids).size === ids.length &&
      ids.every(id => input.candidates.some(candidate => candidate.id === id));
    checks.topRank = ids[0] === expected.topId;
  } else if (task === "assess_query" && Array.isArray(p.questions)) {
    const asksLocation = p.questions.some(q => /\b(state|territory|region|where)\b/i.test(q?.prompt ?? ""));
    checks.clarification = p.sufficient === expected.sufficient &&
      (expected.sufficient ? p.questions.length === 0 : p.questions.length >= 1 && p.questions.length <= 2 && asksLocation);
    semanticReview = "Review relevance, wording and options of clarification questions.";
  } else if (task === "action_plan" && Array.isArray(p.steps)) {
    checks.stepCount = p.steps.length >= expected.minSteps && p.steps.length <= expected.maxSteps;
    semanticReview = expected.review;
  }
  return { checks, errors, prediction, semanticReview };
}
