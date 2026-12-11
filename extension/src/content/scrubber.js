(function () {
  const ns = (globalThis.PointWiseContent = globalThis.PointWiseContent || {});

  const SENSITIVE_FIELD_PATTERNS = [
    /password/i,
    /passcode/i,
    /\bpin\b/i,
    /credit.?card/i,
    /card.?number/i,
    /cvv|cvc|csc/i,
    /expir/i,
    /\botp\b/i,
    /one.?time/i,
    /verification.?code/i,
    /aadhaar|aadhar/i,
    /pan.?number/i,
    /ssn|social.?security/i,
    /passport.?number/i,
    /date.?of.?birth|\bdob\b/i
  ];

  const PII_TEXT_PATTERNS = [
    /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g,
    /\b(?:\d[\s\-]?){13,19}\b/g,
    /(?:\+?\d[\s\-]?){9,13}/g,
    /\b\d{4}\s?\d{4}\s?\d{4}\b/g,
    /\b[A-Z]{5}\d{4}[A-Z]\b/g,
    /\b\d{3}-\d{2}-\d{4}\b/g
  ];

  const REDACTED = "[REDACTED]";

  function isSensitiveField(label, name = "") {
    const haystack = `${label || ""} ${String(name || "").trim()}`;
    return SENSITIVE_FIELD_PATTERNS.some((re) => re.test(haystack));
  }

  function scrubText(raw, maxLen = 85) {
    let s = String(raw || "").replace(/\s+/g, " ").trim();
    if (!s) return "";
    for (const re of PII_TEXT_PATTERNS) {
      s = s.replace(re, REDACTED);
    }
    return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
  }

  ns.isSensitiveField = isSensitiveField;
  ns.scrubText = scrubText;
})();
