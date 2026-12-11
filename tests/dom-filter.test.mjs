import assert from "node:assert/strict";
import test from "node:test";
import { serializeDomForSlm } from "../extension/src/model/prompts.js";
import { MockElement, createMockDocument, loadContentModulesInVm } from "./test-helpers.mjs";

const pw = loadContentModulesInVm();

test("dom-filter extracts interactables, strips junk/ads/private containers, and redacts PII values", () => {
  const { doc, win } = createMockDocument({
    title: "Seva Sindhu - BMTC Student Pass",
    url: "https://sevasindhuservices.karnataka.gov.in/apply?token=secret123#frag",
    rootChildren: [
      new MockElement("script", {}, ["window.__secret = 1;"]),
      new MockElement("style", {}, [".x { color: red; }"]),
      new MockElement("div", { id: "pointwise-overlay-root" }, [
        new MockElement("button", {}, ["PointWise Internal"])
      ]),
      new MockElement("div", { "data-private": "true" }, [
        new MockElement("button", {}, ["Private Wallet"])
      ]),
      new MockElement("div", { "data-lpignore": "true" }, [
        new MockElement("button", {}, ["LP Button"])
      ]),
      new MockElement("div", { class: "ad-slot" }, [
        new MockElement("button", {}, ["Buy Ad"])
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
        new MockElement("textarea", { id: "notes" }, ["Private draft note"]),
        new MockElement("div", { id: "ce", tabindex: "0", contenteditable: "true" }, ["Private editable text"]),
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
        new MockElement("button", { "aria-label": "ID 123412341234" }, ["Continue"]),
        new MockElement("button", { type: "submit" }, ["Apply for BMTC Bus Pass"])
      ]),
      new MockElement("footer", {}, [
        new MockElement("a", { href: "https://sevasindhuservices.karnataka.gov.in/privacy" }, ["Privacy Policy"]),
        new MockElement("a", { href: "https://sevasindhuservices.karnataka.gov.in/privacy" }, ["Privacy Policy"])
      ])
    ]
  });

  const snapshot = structuredClone(pw.filterDom(doc, win));
  assert.equal(snapshot.url, "https://sevasindhuservices.karnataka.gov.in/apply");
  assert.equal(snapshot.title, "Seva Sindhu - BMTC Student Pass");
  assert.deepEqual(snapshot.headings, ["BMTC Student Bus Pass Application"]);

  const labels = snapshot.elements.map((e) => e.label);
  assert.ok(labels.includes("Aadhaar Number"));
  assert.ok(labels.includes("Portal Password"));
  assert.ok(labels.includes("Pass Category"));
  assert.ok(labels.includes("Apply for BMTC Bus Pass"));
  assert.ok(!labels.includes("Hidden Menu Button"));
  assert.ok(!labels.includes("PointWise Internal"));
  assert.ok(!labels.includes("Private Wallet"));
  assert.ok(!labels.includes("LP Button"));
  assert.ok(!labels.includes("Buy Ad"));

  const privacyCount = labels.filter((l) => l === "Privacy Policy").length;
  assert.equal(privacyCount, 1, "Duplicate footer link should be deduplicated");

  const aadhaarNode = snapshot.elements.find((e) => e.label === "Aadhaar Number");
  assert.equal(aadhaarNode.state?.hasValue, true);
  assert.equal(aadhaarNode.sensitivity, "sensitive");
  assert.equal(aadhaarNode.context, "Applicant Identity");

  const scrubbedBtn = snapshot.elements.find((e) => e.label.includes("[REDACTED]"));
  assert.ok(scrubbedBtn, "12-digit number in aria-label should be scrubbed");

  const serialized = JSON.stringify(snapshot);
  assert.ok(!serialized.includes("token=secret123"), "URL query token must be stripped");
  assert.ok(!serialized.includes("9999-8888-7777"), "Aadhaar number must never leak");
  assert.ok(!serialized.includes("TopSecretPass99"), "Password must never leak");
  assert.ok(!serialized.includes("Private draft note"), "Textarea text must never leak");
  assert.ok(!serialized.includes("Private editable text"), "Contenteditable text must never leak");
  assert.ok(!serialized.includes("123412341234"), "Aadhaar-like label text must be scrubbed");

  const slmText = serializeDomForSlm(snapshot);
  assert.ok(!slmText.includes("inViewport"), "Verbose inViewport flag must be omitted from SLM wire text");
});

test("dom-filter traverses open Shadow DOM and finds blocking cover close controls", () => {
  const shadowHost = new MockElement("div", { id: "shadow-host" });
  const shadow = shadowHost.attachShadow({ mode: "open" });
  const shadowBtn = new MockElement("button", { id: "shadow-btn" }, ["Shadow Pay"]);
  shadow.appendChild(shadowBtn);

  const coverClose = new MockElement("button", { id: "close-notice" }, ["Close"]);
  const coverOffsite = new MockElement("a", { href: "https://external.example.com/" }, ["Close"]);
  const cover = new MockElement(
    "div",
    {
      id: "circular-modal",
      _style: { position: "fixed", zIndex: "999" },
      _rect: { top: 0, left: 0, right: 1200, bottom: 750, width: 1200, height: 750 }
    },
    [coverOffsite, coverClose]
  );

  const { doc, win } = createMockDocument({
    rootChildren: [shadowHost, cover],
    coverHits: [coverClose]
  });

  const snapshot = structuredClone(pw.filterDom(doc, win));
  assert.ok(snapshot.elements.some((e) => e.label === "Shadow Pay"));
  assert.equal(snapshot.blockingCover?.label, "Close");

  const resolvedShadow = pw.findByPwId(
    snapshot.elements.find((e) => e.label === "Shadow Pay").id,
    doc
  );
  assert.equal(resolvedShadow?.id, "shadow-btn");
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

  const snapshot = structuredClone(pw.filterDom(doc, win, { maxElements: 5 }));
  assert.equal(snapshot.elements.length, 5);
  assert.equal(snapshot.elements[0].label, "Verify OTP");
  assert.equal(snapshot.elements[0].sensitivity, "otp");
  assert.equal(snapshot.elements[0].context, "Modal: OTP Verification");
});

test("dom-filter prioritizes task-relevant and recovery controls while demoting boilerplate", () => {
  const { doc, win } = createMockDocument({
    rootChildren: [
      new MockElement("main", {}, [
        new MockElement("a", { href: "/privacy" }, ["Privacy Policy"]),
        new MockElement("a", { href: "/sitemap" }, ["Sitemap"]),
        new MockElement("a", { href: "/other" }, ["Water Bill Payment"]),
        new MockElement("a", { href: "/home" }, ["Home"]),
        new MockElement("a", { href: "/bmtc-pass" }, ["BMTC Student Bus Pass"])
      ])
    ]
  });

  const relevantSnap = structuredClone(
    pw.filterDom(doc, win, { relevanceTerms: ["bmtc", "student", "bus", "pass"] })
  );
  assert.equal(relevantSnap.elements[0].label, "BMTC Student Bus Pass");
  assert.ok(
    relevantSnap.elements.findIndex((e) => e.label === "Privacy Policy") >
      relevantSnap.elements.findIndex((e) => e.label === "Water Bill Payment")
  );

  const recoverySnap = structuredClone(
    pw.filterDom(doc, win, { relevanceTerms: ["bmtc"], isRecovery: true })
  );
  assert.ok(recoverySnap.elements.slice(0, 2).some((e) => e.label === "Home"));
});
