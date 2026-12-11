import os
import zipfile
from xml.sax.saxutils import escape

OUTPUT_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "docs", "PointWise_Technical_Documentation.docx")

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def p_title(text):
    return f"""
    <w:p>
      <w:pPr><w:pStyle w:val="Title"/><w:spacing w:before="120" w:after="60"/></w:pPr>
      <w:r><w:t>{escape(text)}</w:t></w:r>
    </w:p>"""


def p_subtitle(text):
    return f"""
    <w:p>
      <w:pPr><w:pStyle w:val="Subtitle"/><w:spacing w:before="0" w:after="200"/></w:pPr>
      <w:r><w:t>{escape(text)}</w:t></w:r>
    </w:p>"""


def p_h1(text):
    return f"""
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/><w:spacing w:before="280" w:after="100"/><w:keepNext/></w:pPr>
      <w:r><w:t>{escape(text)}</w:t></w:r>
    </w:p>"""


def p_h2(text):
    return f"""
    <w:p>
      <w:pPr><w:pStyle w:val="Heading2"/><w:spacing w:before="200" w:after="80"/><w:keepNext/></w:pPr>
      <w:r><w:t>{escape(text)}</w:t></w:r>
    </w:p>"""


def p_body(text, bold_prefix=None):
    prefix_xml = ""
    if bold_prefix:
        prefix_xml = f'<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">{escape(bold_prefix)}</w:t></w:r>'
    return f"""
    <w:p>
      <w:pPr><w:spacing w:before="40" w:after="100" w:line="276" w:lineRule="auto"/></w:pPr>
      {prefix_xml}
      <w:r><w:t xml:space="preserve">{escape(text)}</w:t></w:r>
    </w:p>"""


def p_bullet(bold_prefix, text):
    prefix_xml = ""
    if bold_prefix:
        prefix_xml = f'<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">{escape(bold_prefix)}</w:t></w:r>'
    return f"""
    <w:p>
      <w:pPr>
        <w:pStyle w:val="ListParagraph"/>
        <w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>
        <w:spacing w:before="20" w:after="60" w:line="264" w:lineRule="auto"/>
      </w:pPr>
      {prefix_xml}
      <w:r><w:t xml:space="preserve">{escape(text)}</w:t></w:r>
    </w:p>"""


def p_code(lines):
    runs = []
    for i, line in enumerate(lines):
        if i > 0:
            runs.append("<w:br/>")
        runs.append(f'<w:t xml:space="preserve">{escape(line)}</w:t>')
    return f"""
    <w:p>
      <w:pPr>
        <w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>
        <w:ind w:left="240" w:right="240"/>
        <w:spacing w:before="80" w:after="120" w:line="240" w:lineRule="auto"/>
        <w:pBdr>
          <w:left w:val="single" w:sz="18" w:space="8" w:color="2563EB"/>
        </w:pBdr>
      </w:pPr>
      <w:r>
        <w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/><w:color w:val="0F172A"/></w:rPr>
        {"".join(runs)}
      </w:r>
    </w:p>"""


def p_callout(title, text):
    return f"""
    <w:p>
      <w:pPr>
        <w:shd w:val="clear" w:color="auto" w:fill="EFF6FF"/>
        <w:ind w:left="180" w:right="180"/>
        <w:spacing w:before="100" w:after="140" w:line="264" w:lineRule="auto"/>
        <w:pBdr>
          <w:left w:val="single" w:sz="24" w:space="10" w:color="1D4ED8"/>
          <w:top w:val="single" w:sz="4" w:space="6" w:color="BFDBFE"/>
          <w:bottom w:val="single" w:sz="4" w:space="6" w:color="BFDBFE"/>
          <w:right w:val="single" w:sz="4" w:space="10" w:color="BFDBFE"/>
        </w:pBdr>
      </w:pPr>
      <w:r><w:rPr><w:b/><w:color w:val="1E40AF"/></w:rPr><w:t xml:space="preserve">{escape(title)}: </w:t></w:r>
      <w:r><w:rPr><w:color w:val="1E293B"/></w:rPr><w:t xml:space="preserve">{escape(text)}</w:t></w:r>
    </w:p>"""


def make_table(headers, rows, col_widths):
    grid = "".join(f'<w:gridCol w:w="{w}"/>' for w in col_widths)

    def cell(val, width, is_header=False):
        fill = "1E3A8A" if is_header else "FFFFFF"
        txt_color = "FFFFFF" if is_header else "0F172A"
        bold_xml = "<w:b/>" if is_header else ""
        return f"""
        <w:tc>
          <w:tcPr>
            <w:tcW w:w="{width}" w:type="dxa"/>
            <w:shd w:val="clear" w:color="auto" w:fill="{fill}"/>
            <w:tcMar>
              <w:top w:w="90" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/>
              <w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/>
            </w:tcMar>
          </w:tcPr>
          <w:p>
            <w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>
            <w:r>
              <w:rPr>{bold_xml}<w:sz w:val="20"/><w:color w:val="{txt_color}"/></w:rPr>
              <w:t xml:space="preserve">{escape(str(val))}</w:t>
            </w:r>
          </w:p>
        </w:tc>"""

    header_row = "<w:tr><w:trPr><w:tblHeader/></w:trPr>" + "".join(cell(h, w, True) for h, w in zip(headers, col_widths)) + "</w:tr>"
    data_rows = []
    for row in rows:
        data_rows.append("<w:tr>" + "".join(cell(v, w, False) for v, w in zip(row, col_widths)) + "</w:tr>")

    return f"""
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="{sum(col_widths)}" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
          <w:left w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
          <w:bottom w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
          <w:right w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
        </w:tblBorders>
      </w:tblPr>
      <w:tblGrid>{grid}</w:tblGrid>
      {header_row}
      {"".join(data_rows)}
    </w:tbl>
    <w:p><w:pPr><w:spacing w:before="0" w:after="100"/></w:pPr></w:p>"""


def build_body():
    parts = [
        p_title("PointWise — Technical Architecture & System Guide"),
        p_subtitle("Privacy-First Guided Cursor Assistant for Indian Government Portals (Version 0.5.0 | 2026-12-12)"),
        p_callout(
            "Core Philosophy",
            "PointWise is a non-automated, privacy-first browser assistant. It NEVER clicks buttons, submits forms, or reads private field values (like Aadhaar numbers, OTPs, or passwords). Instead, it verifies official .gov.in / .nic.in portals, filters web pages down to interactable controls, highlights the exact element to act on, explains what the user should do next, and saves progress in memory if the user clicks off-track."
        ),

        p_h1("1. Project Overview & Problem Statement"),
        p_body(
            "Indian government portals (such as Seva Sindhu, Parivahan, e-District, UIDAI, and myScheme) frequently span multiple departments, deep navigation menus, state-specific variations, and complex forms. Citizens often struggle to locate the authentic official website (risking lookalike scam portals) and get lost midway through multi-step procedures."
        ),
        p_body(
            "PointWise solves this inside a Chrome Manifest V3 Side Panel extension. Rather than automating actions on behalf of the user (which introduces security, CAPTCHA, OTP, and consent risks), PointWise acts like an intelligent human co-pilot sitting beside the browser: it helps discover the official website, asks clarifying questions when context is missing, previews a short step plan for user confirmation, and visually highlights each control one step at a time while the user performs every real click and keystroke."
        ),

        p_h1("2. End-to-End User Flow (Example: BMTC Bus Pass)"),
        p_body("The easiest way to explain PointWise in a demo or presentation is to trace a single citizen request from start to finish:"),
        p_bullet("1. Open & Toggle On: ", "The user clicks the PointWise icon in Chrome, opening the persistent Side Panel. An On/Off switch in the header enables or disables DOM scanning and highlights at any time."),
        p_bullet("2. Choose Mode (Two Tabs): ", "Tab 1 ('Current Website') guides the user inside whichever website is already open. Tab 2 ('Search Website') searches verified Indian government websites and launches the chosen one in a new tab."),
        p_bullet("3. Enter Query: ", "In the text box below the tabs, the user types: 'I want to apply for a BMTC bus pass'."),
        p_bullet("4. Context Clarification: ", "If the query lacks required details (e.g., 'I want to apply for a pension scheme' without naming a state, or bus pass category like Student vs. General), the reasoning model asks short follow-up questions with clickable option chips."),
        p_bullet("5. Official Website List & Verification: ", "PointWise searches its curated verified database (gov-sites-db.json) and checks available official government directories (services.india.gov.in, igod.gov.in) plus HTTPS reachability. Only verified .gov.in / .nic.in portals (such as sevasindhuservices.karnataka.gov.in and mybmtc.karnataka.gov.in) are shown."),
        p_bullet("6. Open in New Tab & Confirm Plan: ", "Clicking a listed portal opens it in a new browser tab. PointWise asks the model to generate a concise 3-7 step summary and asks the user to confirm before highlighting begins."),
        p_bullet("7. Visual Highlighting (No Automation): ", "After confirmation, PointWise filters the active page DOM down to interactable controls, determines the next control, scrolls it into view, and renders a non-blocking highlight ring + explanation card beside it (using pointer-events: none so user clicks pass directly to the page)."),
        p_bullet("8. Off-Track & Away Recovery: ", "If the user clicks a wrong link on the portal, PointWise enters OFF_TRACK_ON_SITE and uses the same highlight format (in amber) to point out the Back/Home/Breadcrumb button to return. If the user switches tabs or leaves the site, PointWise pauses in AWAY_FROM_SITE while preserving the entire plan and step progress in memory, automatically resuming when they return."),
        p_bullet("9. Task Completion: ", "Once the confirmation or final step is reached, PointWise announces 'Task Completed' and asks whether the user wants to start a new task or close the extension."),

        p_h1("3. Decoupled Three-Pillar Architecture"),
        p_body(
            "PointWise is intentionally split into three isolated layers connected only through formal contracts in extension/src/contracts/. Because the UI team and the Local SLM team are building their components independently, neither team needs to modify Core orchestration code when attaching their production modules."
        ),
        make_table(
            ["Layer", "Folder(s)", "Owner", "Connection Point & Swappability"],
            [
                ["Contracts (Stable Boundary)", "src/contracts/", "Shared", "Defines messages, UI state snapshot, and the 5-method ModelProvider contract."],
                ["UI Layer (Sample Now)", "src/ui/", "UI Team", "Communicates ONLY via src/ui/bridge-client.js. Replace HTML/CSS/JS or drop in React/Vue without touching Core."],
                ["Model Layer (Groq Default)", "src/model/, src/offscreen/", "Model Team", "Switched via src/model/model-registry.js. Defaults to Groq API (llama-3.3-70b-versatile); Gemini API and local slm-adapter.js + slm-host.js remain swappable."],
                ["Core & Browser Runtime", "src/core/, src/content/, src/background/, src/data/", "Core Team", "Runs site verification, session state machine, memory persistence, DOM filtering, passive click tracking, and Shadow DOM highlighter."]
            ],
            [1800, 1800, 1100, 4500]
        ),
        p_code([
            "+----------------------+        UI_ACTIONS / STATE_UPDATED        +----------------------------+",
            "|   UI Layer (src/ui)  | <--------------------------------------> |   Background & Core Engine |",
            "|  bridge-client.js    |          (chrome.runtime Port)           |  service-worker.js         |",
            "+----------------------+                                          |  session-manager.js        |",
            "                                                                  |  site-verifier.js          |",
            "+----------------------+     ModelProvider Contract (5 methods)   |  storage.js                |",
            "| Model Layer          | <--------------------------------------> +----------------------------+",
            "|  groq-adapter.js     |                                                        ^",
            "|  gemini-adapter.js   |",
            "|  slm-adapter.js      |  --> src/offscreen/slm-host.js (WebGPU/ONNX)           | chrome.tabs",
            "+----------------------+                                                        v",
            "                                                                  +----------------------------+",
            "                                                                  | Content Runtime (Tab)      |",
            "                                                                  |  dom-filter.js (PII-safe)  |",
            "                                                                  |  highlighter.js (ShadowDOM)|",
            "                                                                  |  nav-tracker.js (Passive)  |",
            "                                                                  +----------------------------+"
        ]),

        p_h1("4. File Inventory & Responsibilities"),
        make_table(
            ["File Path", "Layer", "Technical Responsibility"],
            [
                ["extension/manifest.json", "Config", "Chrome MV3 manifest: sidePanel, activeTab, tabs, storage, scripting, webNavigation, offscreen, and all_frames content scripts."],
                ["src/contracts/messages.js", "Contract", "Enumerates SESSION_STATES, UI_MODES, UI_ACTIONS, CORE_EVENTS, CONTENT_ACTIONS, and CONTENT_EVENTS."],
                ["src/contracts/model-interface.js", "Contract", "Validates ModelProvider instances (assertModelProvider) and normalizes/sanitizes model outputs against valid DOM IDs."],
                ["src/contracts/ui-interface.js", "Contract", "Defines default UI snapshot and buildUiSnapshot(), ensuring private storage internals never leak to UI."],
                ["src/contracts/types.d.ts", "Contract", "TypeScript interface definitions for UI and Model teams."],
                ["src/data/gov-sites-db.json", "Data", "Curated database of verified official Indian central and state portals (Seva Sindhu, MyBMTC, DTC, Parivahan, UIDAI, Passport, myScheme, etc.)."],
                ["src/core/site-verifier.js", "Core", "Enforces strict HTTPS .gov.in / .nic.in suffix checks, searches curated DB, queries official directories, and checks live reachability."],
                ["src/core/storage.js", "Core", "Persists session state in both chrome.storage.session and chrome.storage.local with in-memory test fallback."],
                ["src/core/session-manager.js", "Core", "Central state machine handling queries, clarifications, site opening, plan confirmation, step guidance, off-track recovery, and tab switching."],
                ["src/model/prompts.js", "Model", "Compact, SLM-optimized prompt builders, JSON schemas, and serializeDomForSlm() formatter."],
                ["src/model/groq-adapter.js", "Model", "Current default provider calling Groq OpenAI-compatible Chat Completions API (api.groq.com) with JSON object mode."],
                ["src/model/gemini-adapter.js", "Model", "Alternative provider calling Google Gemini REST API (generativelanguage.googleapis.com) with x-goog-api-key and JSON schema mode."],
                ["src/model/slm-adapter.js", "Model", "Drop-in local SLM provider implementing the exact ModelProvider contract via slmRunner, Chrome Prompt API, or Offscreen Document."],
                ["src/model/model-registry.js", "Model", "Single factory switch (createModelProvider) choosing between 'groq', 'gemini', and 'slm-local'."],
                ["src/offscreen/slm-host.html & .js", "Model", "Chrome MV3 Offscreen host page where local WebLLM / Transformers.js / ONNX weights run with WebGPU/Worker support."],
                ["src/content/scrubber.js", "Runtime", "Regex PII scrubber (scrubText) redacting email, phone, Aadhaar, PAN, and card patterns, plus sensitive field detection (isSensitiveField)."],
                ["src/content/sensitivity.js", "Runtime", "Classifies controls and embedded payment/CAPTCHA iframes into captcha, otp, payment, legal, or normal so users receive explicit manual-step warnings."],
                ["src/content/file-validator.js", "Runtime", "In-memory pre-flight file validator checking magic-byte MIME headers, byte size limits, and local OffscreenCanvas image resizing on <input type='file'>."],
                ["src/content/dom-filter.js", "Runtime", "Traverses light + open Shadow DOM, waits for dynamic DOM settle, strips ads/private containers/duplicates, detects blocking covers, scrubs PII, and trims to 90 priority controls."],
                ["src/content/highlighter.js", "Runtime", "Injects isolated Shadow DOM overlay (#pointwise-overlay-root) with ResizeObserver, smooth scroll tracking, sensitivity notice pill, and validation toasts."],
                ["src/content/nav-tracker.js", "Runtime", "Passively listens for clicks, select changes, Enter commits, and DOM mutations only when guidance is active."],
                ["src/content/content-main.js", "Runtime", "Routes background scan, highlight, and clear commands to content modules per frame."],
                ["src/background/service-worker.js", "Runtime", "Wires UI ports, multi-frame DOM aggregation, tab lifecycle listeners, and SessionManager."],
                ["src/ui/bridge-client.js", "UI Bridge", "The sole client interface connecting any UI implementation to the Core background service worker."],
                ["src/ui/panel.html / .css / .js", "Sample UI", "Sample Side Panel UI implementing On/Off switch, 2 mode tabs, query box, settings drawer, and every session state screen."]
            ],
            [2600, 1100, 5500]
        ),

        p_h1("5. Privacy-First DOM Filtering Pipeline"),
        p_body(
            "Small Language Models running locally inside a browser have strict token and memory budgets, while real Indian government portals frequently exceed 200 KB of raw HTML packed with Bootstrap layout divs, inline scripts, CSS, hidden modal templates, and tracking attributes. Sending raw HTML would overflow the SLM context window and expose citizen PII."
        ),
        p_body("PointWise runs a multi-stage deterministic pipeline across src/content/scrubber.js, sensitivity.js, and dom-filter.js so small local SLMs receive high-signal controls with minimal tokens:"),
        p_bullet("1. Settle Hydration & Junk/Ad Exclusion: ", "waitForSettleInfo() pauses briefly (up to 1.2s) for dynamic AJAX tables to settle while ignoring ad-slot noise. dom-filter.js ignores <script>, <style>, <noscript>, <template>, <svg>, hidden/tiny nodes, ad networks (.ad-slot, DoubleClick, AdSense), password-manager containers (data-lpignore, data-1p-ignore, data-private), and PointWise's own #pointwise-overlay-root."),
        p_bullet("2. Open Shadow DOM & Blocking Cover Detection: ", "queryAllDeep() traverses open shadow roots, and findCover() + findClose() detect full-screen blocking circulars/modals so the model can highlight the Close button first."),
        p_bullet("3. Semantic Context, Sensitivity & Deterministic Tagging: ", "Associates each element with its accessible label and nearest parent context (modal, table row, form legend, heading). detectSensitivity() flags captcha/otp/payment/legal controls, and every kept node is tagged with data-pw-id='pw-N' so highlighter.js resolves elements across light and shadow DOM."),
        p_bullet("4. Strict PII Redaction & URL Sanitization: ", "Typed values in text, password, email, telephone, textarea, and contenteditable controls are NEVER read (only boolean state.hasValue). scrubText() redacts Aadhaar, PAN, card, email, and phone patterns from labels/titles, and query tokens are stripped from snapshot.url."),
        p_bullet("5. Task-Relevant Trimming & Two-Stage Fallback: ", "Duplicate links with identical (tag, label, href, context) are removed. Controls matching query/step relevanceTerms, form fields, modals, and recovery links rank highest while generic boilerplate links (Privacy Policy, Sitemap, Accessibility) are demoted. Stage 1 sends only the top 28 relevant elements (~350 tokens) to the model; if the model returns 'uncertain', SessionManager automatically falls back once to the full 90-element list before surfacing uncertainty."),

        p_h1("6. Session State Machine & Off-Track Recovery"),
        p_body(
            "Every guidance session is stored continuously in chrome.storage.session and chrome.storage.local inside SessionManager (src/core/session-manager.js). Because full session state lives outside the webpage, closing a tab, switching to another site, or reloading the service worker never erases progress."
        ),
        make_table(
            ["State", "Meaning", "Transition & Recovery Behavior"],
            [
                ["idle", "Waiting for user query", "Triggered on startup, Reset Task, or Close Extension."],
                ["clarifying", "Need more context from user", "Model detected missing state, city, or pass/scheme category and returned 1-3 follow-up questions."],
                ["selecting_site", "Verified portals listed", "Shown in Search Website mode. Clicking any portal opens it in a new tab and binds targetTabId."],
                ["confirming_plan", "Short step summary ready", "Displays 3-7 step plan before any highlighting occurs; waits for explicit user confirmation."],
                ["guiding", "Active step highlighting", "Scans filtered DOM, asks model for next targetId, highlights control, and waits passively for user interaction."],
                ["off_track_on_site", "User clicked wrong option on site", "Triggered when user clicks an unexpected element. Re-scans wrong view with recoveryContext and highlights Back/Home/Breadcrumb in amber using the same highlight format."],
                ["away_from_site", "User switched tab or left domain", "Triggered by tab switch or navigating off allowed .gov.in origins. Pauses with full plan in memory; clicking Return or navigating back resumes automatically."],
                ["completed", "Goal reached", "Shows Task Completed screen offering 'Start Different Task' or 'Close Extension'."]
            ],
            [1800, 2200, 5200]
        ),
        p_body(
            "Race-Condition & Multi-Tab Protection: SessionManager assigns a monotonic guidanceSeq counter to each scan/inference cycle so an older pre-navigation DOM scan can never overwrite a newer post-navigation page state. In addition, if an official portal legitimately opens a sub-portal in a new tab (target='_blank' to another .gov.in/.nic.in URL), handleChildTabCreated() automatically transfers targetTabId to that official child tab instead of falsely pausing guidance."
        ),

        p_h1("7. Handoff Guide: Replacing Gemini & Sample UI"),
        p_h2("7.1 Replacing Gemini API with the Local SLM (Model Team)"),
        p_bullet("Step 1 — Keep the Contract: ", "Do not alter src/core/session-manager.js or src/contracts/model-interface.js. Your model only needs to expose the 5 methods: init(), assessQuery(), rankOfficialSites(), createActionPlan(), and decideNextAction()."),
        p_bullet("Step 2 — Mount Weights in Offscreen Host: ", "Load your quantized SLM runtime (WebLLM, Transformers.js, or ONNX Runtime WebGPU) inside src/offscreen/slm-host.js and pass your inference function to registerLocalSlmHandler(fn)."),
        p_bullet("Step 3 — Switch Default Provider: ", "In Settings (or src/core/storage.js default settings), change provider from 'gemini' to 'slm-local'. All DOM filtering, prompt serialization, and targetId validation work identically."),
        p_h2("7.2 Replacing the Sample UI (UI Team)"),
        p_bullet("Step 1 — Connect via Bridge Only: ", "Import createUiBridge() from src/ui/bridge-client.js (or build against UI_ACTIONS / CORE_EVENTS in src/contracts/messages.js)."),
        p_bullet("Step 2 — Render Purely from State Snapshots: ", "Subscribe with bridge.subscribe(render) and render your components purely from state.status, state.mode, state.enabled, state.candidateSites, state.plan, state.currentGuide, and state.recovery."),
        p_bullet("Step 3 — Replace Panel Files: ", "Swap extension/src/ui/panel.html, panel.css, and panel.js (or point manifest.json side_panel.default_path to your compiled bundle) without modifying background or content scripts."),

        p_h1("8. Testing, Verification & Loading in Chrome"),
        p_body("Automated test verification covers 30 unit and integration tests across 7 test suites executed with Node.js (npm test / node --test tests/*.test.mjs), plus syntax checks across all 22 extension JS files:"),
        p_bullet("DOM Filtering, Shadow DOM & PII Redaction (dom-filter.test.mjs, scrubber-sensitivity.test.mjs): ", "Verifies junk/ad/private-container stripping, open Shadow DOM traversal, blocking cover close detection, deduplication, Aadhaar/PAN/email/password redaction, sensitivity classification, and compact SLM wire output."),
        p_bullet("Local Pre-Flight File Validator (file-validator.test.mjs): ", "Verifies magic-byte MIME detection (JPEG/PNG/PDF spoofing rejection) and byte-size enforcement locally in memory."),
        p_bullet("Site Verification (site-verifier.test.mjs): ", "Verifies strict HTTPS .gov.in / .nic.in validation, rejection of scam/lookalike URLs, BMTC bus pass ranking, state boosts, and directory link merging."),
        p_bullet("State Machine & Recovery (session-manager.test.mjs): ", "Verifies complete end-to-end flows, wrong-option off-track recovery, away-from-site pause/resume, On/Off switch clearing, official child tab handoff, and extension closing."),
        p_bullet("Model & UI Contracts (model-contract.test.mjs, ui-bridge-contract.test.mjs): ", "Verifies Groq OpenAI-compatible adapter, Gemini REST adapter, LocalSlmAdapter runner compatibility, fabricated targetId rejection, port message correlation, and manifest.json asset existence."),
        p_body("To test live in Chrome or Edge: open chrome://extensions, enable Developer Mode, click 'Load unpacked', select the extension/ folder inside the PointWise repository, click the PointWise toolbar icon to open the Side Panel, and add a Groq API key under Settings."),

        p_h1("9. Project Change Log"),
        make_table(
            ["Date", "Version", "Summary of Changes"],
            [
                ["2026-12-12", "0.5.0", "Added task-relevant DOM scoring and two-stage automatic fallback: dom-filter.js scores elements by query/step relevanceTerms, recovery cues, form controls, and boilerplate demotion; service-worker.js scans valid frames concurrently with relevanceTerms; session-manager.js sends top 28 elements in Stage 1 and automatically retries with the full 90-element list if Stage 1 returns 'uncertain'. Expanded test suite to 30 passing tests."],
                ["2026-12-12", "0.4.0", "Added GroqModelAdapter (groq-adapter.js targeting api.groq.com/openai/v1/chat/completions, defaulting to llama-3.3-70b-versatile) and made Groq the default endpoint in model-registry.js, storage.js, ui-interface.js, and Side Panel Settings without altering ModelProvider, Core, or UI architecture. Added Groq contract test (28 passing tests total across all suites)."],
                ["2026-12-12", "0.3.0", "Applied safe runtime efficiency optimizations without altering UI or Model/SLM contracts: parallelized directory checks + added 10-min reachability/directory cache in site-verifier.js; parallelized multi-frame DOM scans in service-worker.js; switched dom-filter.js visibility checks to native checkVisibility() and TreeWalker shadow traversal; added interactive DOM signature check in nav-tracker.js; skipped persistent storage writes on transient busy flags, added blockingCover zero-token fast-path, strict DOM decisionCache, and navigation-click debouncing in session-manager.js; expanded test suite to 23 passing tests."],
                ["2026-12-11", "0.2.0", "Integrated and ported high-value DOM modules: added scrubber.js (PII text & field scrubbing), sensitivity.js (CAPTCHA/OTP/payment/legal classification), file-validator.js (local magic-byte & size/dimension checking), upgraded dom-filter.js (open Shadow DOM, ad/private exclusion, settle hydration, blocking cover detection, deduplication, URL query stripping, and 90-element / 75-element SLM token trimming), upgraded highlighter.js with ResizeObserver & smooth scroll tracking, and expanded test coverage to 21 passing tests."],
                ["2026-12-11", "0.1.0", "Initial architecture and full MVP implementation of PointWise: MV3 manifest & icons, UI/Core/Model contracts, verified Indian govt sites DB + live verifier, Gemini API adapter (gemini-3.8-flash) + swappable local SLM & offscreen host slot, privacy-first DOM filter, Shadow DOM highlighter, passive navigation tracker, SessionManager with off-track/away recovery, sample Side Panel UI, 15 passing automated tests, and this technical documentation."]
            ],
            [1400, 1000, 6800]
        )
    ]
    return "\n".join(parts)


CONTENT_TYPES_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>"""

RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""

DOC_RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
</Relationships>"""

STYLES_XML = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="{W_NS}">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
        <w:sz w:val="22"/>
        <w:color w:val="1E293B"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:b/><w:sz w:val="44"/><w:color w:val="1E3A8A"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Subtitle">
    <w:name w:val="Subtitle"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:i/><w:sz w:val="22"/><w:color w:val="475569"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="CBD5E1"/></w:pBdr>
    </w:pPr>
    <w:rPr><w:b/><w:sz w:val="30"/><w:color w:val="1E40AF"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:b/><w:sz w:val="25"/><w:color w:val="0F172A"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="ListParagraph">
    <w:name w:val="List Paragraph"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:ind w:left="480" w:hanging="240"/></w:pPr>
  </w:style>
</w:styles>"""

NUMBERING_XML = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="{W_NS}">
  <w:abstractNum w:abstractNumId="0">
    <w:lvl w:ilvl="0">
      <w:start w:val="1"/>
      <w:numFmt w:val="bullet"/>
      <w:lvlText w:val="•"/>
      <w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="480" w:hanging="240"/></w:pPr>
      <w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/></w:rPr>
    </w:lvl>
  </w:abstractNum>
  <w:num w:numId="1">
    <w:abstractNumId w:val="0"/>
  </w:num>
</w:numbering>"""


def generate():
    os.makedirs(os.path.dirname(OUTPUT_PATH), exist_ok=True)
    document_xml = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="{W_NS}">
  <w:body>
    {build_body()}
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/>
    </w:sectPr>
  </w:body>
</w:document>"""

    with zipfile.ZipFile(OUTPUT_PATH, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", CONTENT_TYPES_XML)
        zf.writestr("_rels/.rels", RELS_XML)
        zf.writestr("word/_rels/document.xml.rels", DOC_RELS_XML)
        zf.writestr("word/styles.xml", STYLES_XML)
        zf.writestr("word/numbering.xml", NUMBERING_XML)
        zf.writestr("word/document.xml", document_xml)

    print(f"Generated: {OUTPUT_PATH}")


if __name__ == "__main__":
    generate()
