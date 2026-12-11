import assert from "node:assert/strict";
import test from "node:test";
import { MockElement, createMockDocument, loadDomFilterInVm } from "./test-helpers.mjs";

const filterDom = loadDomFilterInVm();

test("dom-filter extracts interactables, strips junk, and redacts PII values", () => {
  const { doc, win } = createMockDocument({
    title: "Seva Sindhu - BMTC Student Pass",
    url: "https://sevasindhuservices.karnataka.gov.in/apply",
    rootChildren: [
      new MockElement("script", {}, ["window.__secret = 1;"]),
      new MockElement("style", {}, [".x { color: red; }"]),
      new MockElement("div", { id: "pointwise-overlay-root" }, [
        new MockElement("button", {}, ["PointWise Internal"])
      ]),
      new MockElement("h1", {}, ["BMTC Student Bus Pass Application"]),
      new MockElement("div", { _style: { display: "none" } }, [
        new MockElement("button", {}, ["Hidden Menu Button"])
      ]),
      new MockElement("form", {}, [
        new MockElement("legend", {}, ["Applicant Identity"]),
        new MockElement("label", { for: "aadhaar-box" }, ["Aadhaar Number"]),
        new MockElement("input", { id: "aadhaar-box", type: "text", value: "9999-8888-7777" }),
        new MockElement("label", { for: "pass-pwd" }, ["Portal Password"]),
        new MockElement("input", { id: "pass-pwd", type: "password", value: "TopSecretPass99" }),
        new MockElement("label", { for: "pass-type" }, ["Pass Category"]),
        new MockElement("select", {
          id: "pass-type",
          selectedIndex: 1,
          options: [
            { textContent: "-- Select --" },
            { textContent: "Student Pass" },
            { textContent: "General Monthly Pass" }
          ]
        }),
        new MockElement("input", { type: "hidden", name: "csrf", value: "abc123" }),
        new MockElement("button", { type: "submit" }, ["Apply for BMTC Bus Pass"])
      ]),
      new MockElement("footer", {}, [
        new MockElement("a", { href: "https://sevasindhuservices.karnataka.gov.in/privacy" }, ["Privacy Policy"])
      ])
    ]
  });

  const snapshot = structuredClone(filterDom(doc, win));
  assert.equal(snapshot.title, "Seva Sindhu - BMTC Student Pass");
  assert.deepEqual(snapshot.headings, ["BMTC Student Bus Pass Application"]);

  const labels = snapshot.elements.map((e) => e.label);
  assert.ok(labels.includes("Aadhaar Number"));
  assert.ok(labels.includes("Portal Password"));
  assert.ok(labels.includes("Pass Category"));
  assert.ok(labels.includes("Apply for BMTC Bus Pass"));
  assert.ok(!labels.includes("Hidden Menu Button"));
  assert.ok(!labels.includes("PointWise Internal"));

  const aadhaarNode = snapshot.elements.find((e) => e.label === "Aadhaar Number");
  assert.equal(aadhaarNode.state?.hasValue, true);
  assert.equal(aadhaarNode.context, "Applicant Identity");

  const selectNode = snapshot.elements.find((e) => e.label === "Pass Category");
  assert.deepEqual(selectNode.options, ["-- Select --", "Student Pass", "General Monthly Pass"]);

  const serialized = JSON.stringify(snapshot);
  assert.ok(!serialized.includes("9999-8888-7777"), "Aadhaar number must never leak");
  assert.ok(!serialized.includes("TopSecretPass99"), "Password must never leak");
  assert.ok(!serialized.includes("window.__secret"), "Script content must be stripped");

  for (const el of snapshot.elements) {
    assert.match(el.id, /^pw-\d+$/);
  }
});

test("dom-filter prioritizes modal and main form controls within maxElements cap", () => {
  const footerLinks = Array.from({ length: 15 }, (_, i) =>
    new MockElement("a", { href: `/f${i}` }, [`Footer Link ${i}`])
  );
  const { doc, win } = createMockDocument({
    rootChildren: [
      new MockElement("footer", {}, footerLinks),
      new MockElement("div", { role: "dialog" }, [
        new MockElement("h2", {}, ["OTP Verification"]),
        new MockElement("button", {}, ["Verify OTP"])
      ])
    ]
  });

  const snapshot = structuredClone(filterDom(doc, win, { maxElements: 5 }));
  assert.equal(snapshot.elements.length, 5);
  assert.equal(snapshot.elements[0].label, "Verify OTP");
  assert.equal(snapshot.elements[0].context, "Modal: OTP Verification");
});
