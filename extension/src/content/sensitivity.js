(function () {
  const ns = (globalThis.PointWiseContent = globalThis.PointWiseContent || {});

  const RULES = [
    {
      cls: "captcha",
      patterns: [/captcha/i, /challenge/i, /prove.*human/i],
      iframeSrcPatterns: [/recaptcha/i, /hcaptcha\.com/i, /turnstile\.cloudflare\.com/i, /altcha\.org/i]
    },
    {
      cls: "otp",
      patterns: [/one.?time/i, /\botp\b/i, /verification.?code/i, /auth.*code/i]
    },
    {
      cls: "payment",
      patterns: [/credit.?card/i, /card.?number/i, /cvv|cvc/i, /\bupi\b/i, /pay now/i],
      iframeSrcPatterns: [/stripe\.com/i, /razorpay\.com/i, /braintreegateway\.com/i, /paypal\.com/i, /payu\./i]
    },
    {
      cls: "legal",
      patterns: [/i agree/i, /terms.*condition/i, /declaration/i, /i hereby/i, /consent/i]
    }
  ];

  const NOTICES = {
    captcha: "CAPTCHA detected — complete this check yourself.",
    otp: "OTP / verification code required — enter it yourself.",
    payment: "Payment step detected — enter payment details yourself.",
    legal: "Declaration / terms detected — read and confirm yourself."
  };

  function detectSensitivity(elementText = "", surroundingText = "", iframeSrcs = []) {
    const haystack = `${elementText} ${surroundingText}`.toLowerCase();
    for (const rule of RULES) {
      if (rule.patterns.some((re) => re.test(haystack))) return rule.cls;
      if (rule.iframeSrcPatterns?.some((re) => iframeSrcs.some((src) => re.test(src)))) return rule.cls;
    }
    return "normal";
  }

  function getSensitivityNotice(cls) {
    return NOTICES[cls] || "";
  }

  ns.detectSensitivity = detectSensitivity;
  ns.getSensitivityNotice = getSensitivityNotice;
})();
