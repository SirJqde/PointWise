export const VOICE_EVAL_CASES = [
    {
        id: "eval-01",
        lang: "en-IN",
        phrase: "Apply for a student bus pass",
        keywords: ["student", "bus", "pass"],
        canned: {
            element_id: "pw-eval-bus-pass",
            instruction_text: "Click Apply for Student Bus Pass to open the pass application.",
            on_screen_label: "Apply for Student Bus Pass",
            confidence: 0.94
        }
    },
    {
        id: "eval-02",
        lang: "en-IN",
        phrase: "Check my application status",
        keywords: ["status", "track", "application"],
        canned: {
            element_id: "pw-eval-status",
            instruction_text: "Click Track Application Status to view your current stage.",
            on_screen_label: "Track Application Status",
            confidence: 0.93
        }
    },
    {
        id: "eval-03",
        lang: "en-IN",
        phrase: "Renew my driving licence",
        keywords: ["driving", "licence", "license", "renew"],
        canned: {
            element_id: "pw-eval-dl-renew",
            instruction_text: "Select Driving Licence Renewal from the transport services list.",
            on_screen_label: "Driving Licence Renewal",
            confidence: 0.91
        }
    },
    {
        id: "eval-04",
        lang: "en-IN",
        phrase: "Download my income certificate",
        keywords: ["income", "certificate", "download"],
        canned: {
            element_id: "pw-eval-income-cert",
            instruction_text: "Click Download Certificate next to your approved income certificate.",
            on_screen_label: "Download Certificate",
            confidence: 0.92
        }
    },
    {
        id: "eval-05",
        lang: "en-IN",
        phrase: "Where do I upload my photo",
        keywords: ["upload", "photo", "image"],
        canned: {
            element_id: "pw-eval-upload-photo",
            instruction_text: "Choose Upload Applicant Photo to select your passport-size file.",
            on_screen_label: "Upload Applicant Photo",
            confidence: 0.9
        }
    },
    {
        id: "eval-06",
        lang: "en-IN",
        phrase: "Click submit application",
        keywords: ["submit", "form"],
        canned: {
            element_id: "pw-eval-submit",
            instruction_text: "Review your entries carefully, then click Submit Application yourself.",
            on_screen_label: "Submit Application",
            confidence: 0.95
        }
    },
    {
        id: "eval-07",
        lang: "en-IN",
        phrase: "Go back to the home page",
        keywords: ["home", "back"],
        canned: {
            element_id: "pw-eval-home",
            instruction_text: "Click Home in the top menu to return to the portal start page.",
            on_screen_label: "Home",
            confidence: 0.94
        }
    },
    {
        id: "eval-08",
        lang: "en-IN",
        phrase: "Open OTP verification",
        keywords: ["otp", "verify", "verification"],
        canned: {
            element_id: "pw-eval-otp",
            instruction_text: "Select Verify with OTP and enter the code manually on the portal.",
            on_screen_label: "Verify with OTP",
            confidence: 0.89
        }
    },
    {
        id: "eval-09",
        lang: "en-IN",
        phrase: "Select Karnataka as my state",
        keywords: ["state", "karnataka", "select"],
        canned: {
            element_id: "pw-eval-state",
            instruction_text: "Open the State dropdown and select Karnataka yourself.",
            on_screen_label: "Select State",
            confidence: 0.91
        }
    },
    {
        id: "eval-10",
        lang: "en-IN",
        phrase: "Find the fee payment link",
        keywords: ["fee", "payment", "pay"],
        canned: {
            element_id: "pw-eval-pay-fee",
            instruction_text: "Click Proceed to Fee Payment and complete payment directly on the portal.",
            on_screen_label: "Proceed to Fee Payment",
            confidence: 0.9
        }
    },
    {
        id: "eval-11",
        lang: "en-IN",
        phrase: "Open scholarship renewal",
        keywords: ["scholarship", "renewal"],
        canned: {
            element_id: "pw-eval-scholarship",
            instruction_text: "Click Renewal Application under the scholarship portal menu.",
            on_screen_label: "Renewal Application",
            confidence: 0.88
        }
    },
    {
        id: "eval-12",
        lang: "en-IN",
        phrase: "Download acknowledgment receipt",
        keywords: ["acknowledgment", "receipt", "acknowledgement"],
        canned: {
            element_id: "pw-eval-receipt",
            instruction_text: "Click Print Acknowledgment Receipt to save a copy for your records.",
            on_screen_label: "Print Acknowledgment Receipt",
            confidence: 0.92
        }
    },
    {
        id: "eval-13",
        lang: "en-IN",
        phrase: "Register as a new citizen",
        keywords: ["register", "new", "citizen", "signup"],
        canned: {
            element_id: "pw-eval-register",
            instruction_text: "Click New User Registration to create your portal account.",
            on_screen_label: "New User Registration",
            confidence: 0.91
        }
    },
    {
        id: "eval-14",
        lang: "en-IN",
        phrase: "Update my residential address",
        keywords: ["address", "update", "residential"],
        canned: {
            element_id: "pw-eval-address",
            instruction_text: "Select Address Update Services from the citizen dashboard.",
            on_screen_label: "Address Update Services",
            confidence: 0.89
        }
    },
    {
        id: "eval-15",
        lang: "en-IN",
        phrase: "Close this popup window",
        keywords: ["close", "popup", "dialog", "dismiss"],
        canned: {
            element_id: "pw-eval-close-modal",
            instruction_text: "Click Close Notice to dismiss the announcement overlay.",
            on_screen_label: "Close Notice",
            confidence: 0.93
        }
    }
];
/**
 * Simulated page elements matching the 15 English eval phrases for dev testing.
 */
export const VOICE_EVAL_ELEMENTS = VOICE_EVAL_CASES.map((item) => ({
    element_id: item.canned.element_id ?? item.id,
    label: item.canned.on_screen_label,
    role: "button"
}));
