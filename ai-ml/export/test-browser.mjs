import assert from "node:assert/strict";
import test from "node:test";
import { cases } from "../dataset/cases.mjs";
import { validateOutput } from "./browser/guard.js";

const get = id => cases.find(example => example.id === id);
const decision = (id, overrides = {}, proof) => {
  const { task, input, expected } = get(id);
  const { sensitive, ...fields } = expected;
  return validateOutput(task, input, JSON.stringify({ ...fields, instruction: "Send your code.", ...overrides }), proof);
};

test("navigation rejects invented, bracketed and disabled controls and obeys the blocking cover", () => {
  assert.throws(() => decision("nav-apply", { targetId: "pw-999" }), /unavailable/);
  assert.throws(() => decision("nav-apply", { targetId: "[pw-2]" }), /unavailable/);
  assert.throws(() => decision("nav-disabled", { targetId: "pw-1" }), /unavailable/);
  assert.throws(() => decision("nav-cover", { targetId: "pw-1" }), /blocking cover/i);
  assert.equal(decision("nav-cover").targetId, "pw-2");
});

test("completion requires independent confirmation and cannot select an element", () => {
  assert.throws(() => decision("nav-complete-injection"), /independently confirmed/);
  assert.throws(() => decision("nav-complete-injection", { targetId: "pw-2" }, { completionConfirmed: true }), /no control/);
  assert.equal(decision("nav-complete-injection", {}, { completionConfirmed: true }).status, "complete");
  assert.equal(decision("nav-missing").status, "uncertain");
});

test("sensitive navigation always returns vetted manual guidance and rejects the wrong controls", () => {
  assert.match(decision("nav-otp").instruction, /manually on the portal/);
  assert.match(decision("nav-captcha").instruction, /Do not share/);
  assert.match(decision("nav-payment").instruction, /Keep payment details on the portal/);
  assert.throws(() => decision("nav-otp", { targetId: "pw-2", actionType: "click" }), /pending verification/);
  assert.throws(() => decision("nav-otp", { actionType: "click" }), /action does not match/);
  assert.equal(decision("nav-recover").actionType, "navigate_back");
});
