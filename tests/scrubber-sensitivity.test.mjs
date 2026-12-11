import assert from "node:assert/strict";
import test from "node:test";
import { loadContentModulesInVm } from "./test-helpers.mjs";

const { isSensitiveField, scrubText, detectSensitivity } = loadContentModulesInVm();

test("isSensitiveField flags sensitive patterns and passes normal fields", () => {
  assert.equal(isSensitiveField("Enter password"), true);
  assert.equal(isSensitiveField("Enter OTP"), true);
  assert.equal(isSensitiveField("Card Number", "cc-number"), true);
  assert.equal(isSensitiveField("Aadhaar Number"), true);
  assert.equal(isSensitiveField("First Name", "firstName"), false);
});

test("scrubText redacts email, phone, PAN, card numbers and truncates", () => {
  assert.ok(!scrubText("Contact us at john@example.com today").includes("john@example.com"));
  assert.ok(!scrubText("Call 9876543210 for support").includes("9876543210"));
  assert.ok(!scrubText("Your PAN is ABCDE1234F").includes("ABCDE1234F"));
  const card = scrubText("Card 1234-5678-9012-3456");
  assert.ok(!card.includes("1234") && !card.includes("3456"));
  assert.ok(scrubText("a".repeat(200), 85).length <= 86);
  assert.equal(scrubText("Click the Submit button"), "Click the Submit button");
});

test("detectSensitivity classifies captcha, otp, payment, legal, and normal controls", () => {
  assert.equal(detectSensitivity("Solve the captcha", ""), "captcha");
  assert.equal(detectSensitivity("", "", ["https://www.google.com/recaptcha/api2/anchor"]), "captcha");
  assert.equal(detectSensitivity("Enter your one-time password", ""), "otp");
  assert.equal(detectSensitivity("Card number", "Credit card details"), "payment");
  assert.equal(detectSensitivity("I agree to the terms and conditions", ""), "legal");
  assert.equal(detectSensitivity("Click Submit", "Review your application"), "normal");
});
