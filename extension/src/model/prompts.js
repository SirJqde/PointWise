export const SYSTEM_INSTRUCTION =
  "You are PointWise, a privacy-first guided navigation assistant for Indian government websites. " +
  "You NEVER automate clicks or typing; you only explain which element the user should interact with next. " +
  "Respond strictly in valid JSON matching the requested schema.";

export const SCHEMAS = {
  ASSESS_QUERY: {
    type: "OBJECT",
    properties: {
      sufficient: { type: "BOOLEAN" },
      clarifiedContext: {
        type: "OBJECT",
        properties: {
          state: { type: "STRING" },
          city: { type: "STRING" },
          category: { type: "STRING" },
          serviceType: { type: "STRING" }
        }
      },
      siteQueryHint: { type: "STRING" },
      questions: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            id: { type: "STRING" },
            prompt: { type: "STRING" },
            options: { type: "ARRAY", items: { type: "STRING" } }
          },
          required: ["id", "prompt"]
        }
      }
    },
    required: ["sufficient", "questions"]
  },
  RANK_SITES: {
    type: "OBJECT",
    properties: {
      rankings: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            id: { type: "STRING" },
            relevanceScore: { type: "NUMBER" },
            reason: { type: "STRING" }
          },
          required: ["id", "relevanceScore", "reason"]
        }
      }
    },
    required: ["rankings"]
  },
  ACTION_PLAN: {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      summary: { type: "STRING" },
      steps: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            stepNumber: { type: "INTEGER" },
            title: { type: "STRING" },
            description: { type: "STRING" }
          },
          required: ["stepNumber", "title", "description"]
        }
      }
    },
    required: ["title", "summary", "steps"]
  },
  NEXT_ACTION: {
    type: "OBJECT",
    properties: {
      status: { type: "STRING", enum: ["guide", "recover", "complete", "uncertain"] },
      targetId: { type: "STRING", nullable: true },
      actionType: { type: "STRING", enum: ["click", "input", "select", "navigate_back", "read"] },
      instruction: { type: "STRING" },
      stepIndex: { type: "INTEGER" },
      reasoning: { type: "STRING" }
    },
    required: ["status", "actionType", "instruction"]
  }
};

export function serializeDomForSlm(filteredDom, maxElements = 75) {
  if (!filteredDom) return "No DOM snapshot available.";
  const lines = [
    `URL: ${filteredDom.url || ""}`,
    `TITLE: ${filteredDom.title || ""}`
  ];
  if (filteredDom.headings?.length) {
    lines.push(`HEADINGS: ${filteredDom.headings.join(" | ")}`);
  }
  if (filteredDom.breadcrumbs?.length) {
    lines.push(`BREADCRUMBS: ${filteredDom.breadcrumbs.join(" > ")}`);
  }
  if (filteredDom.activeModal) {
    lines.push(`ACTIVE_MODAL: ${filteredDom.activeModal}`);
  }
  if (filteredDom.blockingCover?.closeTargetId) {
    lines.push(`BLOCKING_COVER: [${filteredDom.blockingCover.closeTargetId}] "${filteredDom.blockingCover.label}"`);
  }
  lines.push("INTERACTABLES:");
  for (const el of (filteredDom.elements || []).slice(0, maxElements)) {
    const parts = [`[${el.id}]`, el.tag];
    if (el.type) parts.push(`type=${el.type}`);
    if (el.role) parts.push(`role=${el.role}`);
    parts.push(`"${el.label}"`);
    if (el.context) parts.push(`in(${el.context})`);
    if (el.href) parts.push(`href=${el.href}`);
    if (el.options?.length) parts.push(`options=[${el.options.slice(0, 6).join(", ")}]`);
    const flags = [];
    if (el.sensitivity && el.sensitivity !== "normal") flags.push(`!${el.sensitivity}`);
    if (el.state) {
      for (const [k, v] of Object.entries(el.state)) {
        if (v && k !== "inViewport") flags.push(k);
      }
    }
    if (flags.length) parts.push(`{${flags.join(",")}}`);
    lines.push(parts.join(" "));
  }
  return lines.join("\n");
}

export function buildAssessQueryPrompt({ query, mode, currentSite, context, candidateSites }) {
  return JSON.stringify({
    task: "Assess whether user query has enough context to find the right official Indian government portal or plan steps.",
    rules: [
      "If state, city/authority, or essential category (e.g. Student vs General pass, Fresh vs Renewal) is missing and required to identify the right portal or steps, set sufficient=false and ask 1-2 short clarifying questions with clickable options.",
      "Do NOT ask unnecessary questions if the query already identifies the entity/portal (e.g., 'BMTC bus pass' already implies Bengaluru, Karnataka, unless pass type helps).",
      "Extract any inferred state, city, category, or serviceType into clarifiedContext."
    ],
    input: {
      mode,
      query,
      existingContext: context || {},
      currentSite: currentSite || null,
      candidateSites: (candidateSites || []).map((s) => ({ id: s.id, name: s.name, state: s.state, url: s.url }))
    }
  });
}

export function buildRankSitesPrompt({ query, context, candidates }) {
  return JSON.stringify({
    task: "Rank the verified official Indian government websites by relevance to the user query and context.",
    rules: ["Only rank provided candidates by id. Never invent URLs."],
    input: {
      query,
      context: context || {},
      candidates: (candidates || []).map((c) => ({
        id: c.id,
        name: c.name,
        url: c.url,
        state: c.state,
        category: c.category,
        description: c.description
      }))
    }
  });
}

export function buildActionPlanPrompt({ query, context, site, pageSummary }) {
  return JSON.stringify({
    task: "Create a concise 3-7 step user guide summary for completing the user's goal on this official website.",
    rules: [
      "Keep summary short (1-2 sentences) and each step concise and practical.",
      "Reflect privacy-first guidance: user performs logins, OTPs, CAPTCHAs, and form inputs manually."
    ],
    input: { query, context: context || {}, site, pageSummary: pageSummary || null }
  });
}

export function buildNextActionPrompt({
  query,
  context,
  plan,
  currentStepIndex,
  filteredDom,
  history,
  recoveryContext
}) {
  const domText = serializeDomForSlm(filteredDom);
  const payload = {
    task: recoveryContext
      ? "User went off-track by clicking a wrong option or leaving the expected path. Pick the exact element in INTERACTABLES to guide them back to the task."
      : "Pick the exact single element from INTERACTABLES that the user should interact with next for the current step, or mark status='complete' if the confirmation/completion state is visible.",
    rules: [
      "targetId MUST match an exact [pw-...] ID from INTERACTABLES, or be null only if status='complete' or 'uncertain'.",
      "If BLOCKING_COVER is shown and blocks the page, guide the user to click its closeTargetId first.",
      "Never fabricate element IDs.",
      "Keep instruction to 1-2 clear sentences telling the user what to do (e.g., Click X, Select Y, Enter your details in Z).",
      "If recoveryContext is provided, set status='recover' and actionType='navigate_back' when pointing to Back/Home/Close/Breadcrumb to return."
    ],
    query,
    context: context || {},
    planSteps: plan?.steps || [],
    currentStepIndex,
    recentHistory: (history || []).slice(-5),
    recoveryContext: recoveryContext || null
  };
  return `${JSON.stringify(payload)}\n\n${domText}`;
}
