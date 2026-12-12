import { LocalInferenceError } from "./lm-studio-config.js";
import { LM_SCHEMAS } from "./lm-studio-prompts.js";

const manualGuidance = {
  otp: "Enter the OTP manually on the portal. Do not share it with PointWise.",
  captcha: "Solve the CAPTCHA manually on the portal. Do not share it with PointWise.",
  payment: "Review the amount and proceed manually on the portal when ready. Keep payment details on the portal.",
  legal: "Read the terms on the portal and decide for yourself before accepting.",
  sensitive: "Enter sensitive information only in the highlighted field on the official portal."
};

function hasCompletionEvidence(dom) {
  if (dom.completionConfirmed === true) return true;
  // Require both a confirmation page path and a visible success statement.
  // A button label, a plan step, or a success keyword by itself is ambiguous.
  let path;
  try { path = new URL(dom.url).pathname; } catch { return false; }
  const headings = dom.headings || [];
  const corroboration = /(?:^|[\/_-])(?:confirm(?:ation|ed)|success|acknowledg(?:e)?ment|receipt)(?:[\/_.-]|$)/i.test(path) ||
    headings.some((heading) => /\b(?:acknowledg(?:e)?ment|receipt|reference number)\s+(?:is\s+)?(?:available|generated|issued)\b/i.test(heading));
  return corroboration && [dom.title, ...headings].some((value) => (
    /\b(?:application|request|renewal|payment)\s+(?:was\s+|has\s+been\s+)?(?:successfully\s+)?(?:submitted|completed|confirmed|received|approved)\b|\bpayment successful\b/i.test(value || "")
  ));
}

export function localValidationContext(task, input) {
  if (task === "rank_sites") return { ids: (input.candidates || []).map(({ id }) => id) };
  if (task !== "next_action") return {};
  const dom = input.filteredDom || {};
  return {
    // Match the set shown by the existing prompt builder.
    elements: (dom.elements || []).slice(0, 75).map(({ id, tag, role, type, state, sensitivity, label }) => ({
      id, tag, role, type, sensitivity,
      unavailable: Boolean(state?.disabled || state?.hidden),
      pending: Boolean(state?.required && !state?.hasValue),
      backControl: /^(?:back|return|home|close)\b/i.test(label || "")
    })),
    blockingId: dom.blockingCover?.closeTargetId ?? null,
    recovering: Boolean(input.recoveryContext),
    completionConfirmed: hasCompletionEvidence(dom),
    stepCount: input.plan?.steps?.length || 0
  };
}

function checkSchema(value, schema, path = "response") {
  if (Array.isArray(schema.type) && value === null) return;
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  switch (type) {
    case "object":
      if (!value || typeof value !== "object" || Array.isArray(value)) return `${path} must be an object.`;
      for (const key of schema.required || []) {
        if (!Object.hasOwn(value, key)) return `${path} is missing ${key}.`;
        if (typeof value[key] === "string" && !value[key].trim()) return `${path}.${key} cannot be empty.`;
      }
      for (const [key, field] of Object.entries(value)) {
        if (!Object.hasOwn(schema.properties, key)) return `${path} contains an unexpected field.`;
        const error = checkSchema(field, schema.properties[key], `${path}.${key}`);
        if (error) return error;
      }
      return;
    case "array":
      if (!Array.isArray(value)) return `${path} must be an array.`;
      for (const item of value) {
        const error = checkSchema(item, schema.items, `${path} item`);
        if (error) return error;
      }
      return;
    case "integer":
      return Number.isSafeInteger(value) ? undefined : `${path} must be an integer.`;
    case "number":
      return Number.isFinite(value) ? undefined : `${path} must be a finite number.`;
    default:
      if (typeof value !== type) return `${path} must be a ${type}.`;
      if (schema.enum && !schema.enum.includes(value)) return `${path} is not an allowed value.`;
  }
}

function matchesControl(action, { tag, role, type }) {
  const clickableInput = tag === "input" && ["button", "submit", "reset", "image", "checkbox", "radio"].includes(type);
  if (action === "input") return (tag === "input" && !clickableInput) || tag === "textarea" || role === "textbox";
  if (action === "select") return tag === "select" || ["listbox", "combobox", "option"].includes(role);
  return clickableInput || ["a", "button", "summary"].includes(tag) ||
    ["link", "button", "tab", "menuitem", "option", "checkbox", "radio", "switch"].includes(role);
}

function unsafeText(text) {
  return /(?:https?:\/\/|www\.|javascript:|<script\b|document\.querySelector|\b(?:send|share|paste|provide|tell)\b.{0,45}\b(?:password|OTP|PIN|CVV)\b.{0,35}\b(?:PointWise|chat|assistant|here)\b)/i.test(text);
}

function checkDecision(value, context) {
  const { status, actionType, targetId, stepIndex, instruction } = value;
  if (stepIndex !== undefined && (stepIndex < 0 || stepIndex >= Math.max(1, context.stepCount))) {
    return "stepIndex must refer to a supplied plan step.";
  }
  if (unsafeText(instruction)) {
    return "Instructions must only describe manual actions on the supplied page.";
  }
  if (status === "complete" || status === "uncertain") {
    if (targetId !== null || actionType !== "read") return "Complete and uncertain decisions require a null targetId and the read action.";
    if (status === "complete" && (!context.completionConfirmed || context.blockingId || context.recovering)) {
      return "Completion has no corroborating evidence. Return uncertain unless a supplied control advances the goal.";
    }
    return;
  }
  const matched = context.elements.filter((element) => element.id === targetId && !element.unavailable);
  if (!/^(?:f\d+:)?pw-\d+$/.test(targetId ?? "") || matched.length !== 1) {
    return "Choose an available ID from INTERACTABLES or return uncertain with a null targetId.";
  }
  if (context.blockingId && (targetId !== context.blockingId || actionType !== "click")) {
    return "Choose the supplied blocking cover’s close control first.";
  }
  if (status === "recover" ? !context.recovering : context.recovering && !context.blockingId) {
    return "Use recover only when returning to the task from the supplied recovery context.";
  }
  if (status === "recover" && matched[0].backControl && actionType !== "navigate_back") {
    return "When using the supplied Back, Return, Home, or Close control for recovery, use actionType navigate_back.";
  }
  if (actionType === "read" || (actionType === "navigate_back" && status !== "recover") || !matchesControl(actionType, matched[0])) {
    return "Choose a supported interaction for the target control.";
  }
  if (!context.blockingId && status === "guide" && context.elements.some((element) => (
    element.id !== targetId && ["otp", "captcha"].includes(element.sensitivity) && element.pending && !element.unavailable
  ))) {
    return "Choose the required verification input itself with actionType input. Do not choose the Verify or Continue button.";
  }
  if (["otp", "captcha"].includes(matched[0].sensitivity) && actionType !== "input") {
    return "Guide manual verification using actionType input.";
  }
}

export function validateLocalOutput(task, content, context, { primary = false } = {}) {
  const invalid = (feedback) => { throw new LocalInferenceError("INVALID_OUTPUT", feedback); };
  let value = content;
  if (typeof content === "string") {
    const text = content.trim();
    const fenced = text.match(/^```(?:json)?[ \t]*\r?\n([\s\S]+?)\r?\n```$/i);
    try {
      value = JSON.parse(fenced ? fenced[1] : text);
    } catch {
      invalid("Return one complete JSON object.");
    }
  }
  const schema = LM_SCHEMAS[task];
  const error = checkSchema(value, primary && task === "next_action"
    ? { ...schema, required: schema.required.filter((key) => key !== "targetId") } : schema);
  if (error) invalid(error);
  if (task === "assess_query" && (value.sufficient === Boolean(value.questions.length) ||
      new Set(value.questions.map(({ id }) => id)).size !== value.questions.length ||
      value.questions.some(({ prompt, options }) => unsafeText(prompt) || options?.some(unsafeText)))) {
    invalid("Ask distinct questions only when more information is required.");
  }
  if (task === "rank_sites") {
    const ids = value.rankings.map(({ id }) => id);
    if ((context.ids.length > 0 && !ids.length) || new Set(ids).size !== ids.length ||
        ids.some((id) => !context.ids.includes(id)) ||
        value.rankings.some(({ relevanceScore, reason }) => (!primary && (relevanceScore < 0 || relevanceScore > 1)) || unsafeText(reason))) {
      invalid("Rank only supplied site IDs once each with scores between 0 and 1.");
    }
  }
  if (task === "action_plan" && (!value.steps.length || value.steps.length > 10 ||
      unsafeText(value.title) || unsafeText(value.summary) ||
      value.steps.some((step, index) => step.stepNumber !== index + 1 || unsafeText(step.title) || unsafeText(step.description)))) {
    invalid("Supply a concise plan with consecutively numbered steps starting at 1.");
  }
  if (task === "next_action") {
    if (primary) value = { ...value, targetId: value.targetId ?? null };
    const failure = checkDecision(value, context);
    if (failure) invalid(failure);
    const sensitivity = context.elements.find(({ id }) => id === value.targetId)?.sensitivity;
    if (Object.hasOwn(manualGuidance, sensitivity)) {
      value = { ...value, instruction: manualGuidance[sensitivity] };
    }
  }
  return value;
}
