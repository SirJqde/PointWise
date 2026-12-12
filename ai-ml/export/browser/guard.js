import { modelRequest } from "./shared/config/tasks.mjs";
import { schemaErrors } from "./shared/evaluation/score.mjs";

export const tokenBudgets = { assess_query: 224, rank_sites: 256, action_plan: 384, next_action: 160 };

const manual = {
  otp: "Enter the OTP manually on the portal. Do not share it with PointWise.",
  captcha: "Solve the CAPTCHA manually on the portal. Do not share it with PointWise.",
  payment: "Review the amount and continue manually on the portal when ready. Keep payment details on the portal.",
  legal: "Read the terms on the portal and make your own decision before accepting."
};
const guidance = {
  click: "Click the highlighted control.",
  input: "Enter the requested information in the highlighted field on the portal.",
  select: "Choose the option that matches your request in the highlighted control.",
  navigate_back: "Use the highlighted control to return to the previous step."
};

export function validateOutput(task, input, content, { completionConfirmed = false } = {}) {
  let value;
  try { value = JSON.parse(content); }
  catch { throw new Error("Gemma did not return plain JSON"); }
  const errors = schemaErrors(value, modelRequest(task, input).schema);
  if (errors.length) throw new Error("Gemma response schema: " + errors.join(", "));
  if (task === "rank_sites") {
    const ids = value.rankings.map(entry => entry.id);
    if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !input.candidates.some(site => site.id === id))) {
      throw new Error("Gemma selected an unknown or duplicate candidate");
    }
  }
  if (task !== "next_action") return value;
  if (!Object.hasOwn(value, "targetId") || !value.instruction.trim()) throw new Error("Incomplete navigation decision");
  const { status, actionType, targetId } = value;
  const { elements, blockingCover } = input.filteredDom;
  if (status === "complete" || status === "uncertain") {
    if (targetId !== null || actionType !== "read") throw new Error("Terminal decision must select no control");
    if (status === "complete" && (!completionConfirmed || blockingCover || input.recoveryContext)) {
      throw new Error("Completion has not been independently confirmed");
    }
    return { status, actionType, targetId, instruction: status === "complete"
      ? "The task is complete." : "I could not verify a safe next action on this page." };
  }
  const available = elements.filter(el => el.id === targetId && !el.state?.disabled && !el.state?.hidden
    && el.state?.inViewport !== false);
  if (!/^pw-\d+$/.test(targetId ?? "") || available.length !== 1) throw new Error("Gemma target is unavailable");
  const [target] = available;
  if (blockingCover && (targetId !== blockingCover.closeTargetId || actionType !== "click")) {
    throw new Error("Dismiss the blocking cover first");
  }
  if (input.recoveryContext && !blockingCover && (status !== "recover" || actionType !== "navigate_back")) {
    throw new Error("Expected a recovery decision");
  }
  if ((status === "recover" || actionType === "navigate_back") &&
      (!input.recoveryContext || status !== "recover" || actionType !== "navigate_back" ||
       !/^(?:back\b|home\b|close\b|return\b)/i.test(target.label))) {
    throw new Error("Recovery control was not verified");
  }
  const allowedActions = { input: ["input"], textarea: ["input"], select: ["select"],
    button: ["click", "navigate_back"], a: ["click", "navigate_back"] };
  const targetActions = target.tag === "input" && ["button", "submit", "checkbox", "radio"].includes(target.type)
    ? ["click"] : allowedActions[target.tag] ?? [];
  if (!targetActions.includes(actionType)) throw new Error("Gemma action does not match the control");
  if (!blockingCover && status !== "recover" && elements.some(el => el.id !== targetId &&
      ["otp", "captcha"].includes(el.sensitivity) && el.state?.required &&
      !el.state?.hasValue && !el.state?.disabled)) throw new Error("Complete the pending verification manually first");
  if (target.sensitivity && target.sensitivity !== "normal") {
    if (!Object.hasOwn(manual, target.sensitivity) ||
        (["otp", "captcha"].includes(target.sensitivity) ? actionType !== "input" : actionType !== "click")) {
      throw new Error("Unverified sensitive operation");
    }
    return { status, actionType, targetId, instruction: manual[target.sensitivity] };
  }
  return { status, actionType, targetId, instruction: guidance[actionType] };
}
