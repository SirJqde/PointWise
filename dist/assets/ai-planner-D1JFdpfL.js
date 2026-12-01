import{p as x}from"./gemini-client-DK6J5Z0V.js";const w={en:"English",hi:"Hindi",kn:"Kannada",ta:"Tamil"},G=["gemini-2.5-flash","gemini-2.0-flash"],O={functionDeclarations:[{name:"guide_page",description:"Inspects the currently open website's scrubbed interactive elements (buttons, links, inputs, forms) to gather context before deciding on clarifying questions or creating a grounded Plan of Action.",parameters:{type:"OBJECT",properties:{reason:{type:"STRING",description:"Brief reason why page context is needed to decide next steps."}},required:["reason"]}}]};async function L(e){var o,p,f,g;const a=!!e.contextProvided;let t=null;const n=[{role:"user",parts:[{text:P(e.taskGoal,e.pageUrl??"",a)+(e.language?`
Write all user-facing strings in `+w[e.language]+".":"")+(e.lost?`
The user is lost. Use the live snapshot and these recent page origins to identify their current position and next safe step: `+JSON.stringify(e.visitedPages??[]):"")+`
Include a top-level "confidence" of high, medium or low and a concise "reason" explaining the next step. Use low if the next step is uncertain.`}]}];let u={message:"Gemini couldn’t prepare a plan. Try again.",recovery:"retry"};for(const k of G){let h=!1;for(let v=0;v<3;v++)try{const l=await x({model:k,payload:{contents:n,tools:[O],generationConfig:{temperature:.15,maxOutputTokens:1024}},...e.apiKeyOverride?{apiKeyOverride:e.apiKeyOverride}:{},signal:AbortSignal.timeout(14e3)});if(l.status===404){h=!0;break}if(!l.ok){const s=l.status===400?await l.text().catch(()=>""):"";l.status===401||l.status===403||/API_KEY_INVALID|API key not valid/i.test(s)?u=e.apiKeyOverride?{message:"Gemini rejected the API key or its permissions. Update it in the PointWise popup, then try again.",recovery:"api-key"}:{message:"Gemini proxy request was rejected. Try again in a moment.",recovery:"retry"}:l.status===429&&(u.message="Gemini’s request limit was reached. Wait a moment, then try again.");break}const d=await l.json(),m=((f=(p=(o=d==null?void 0:d.candidates)==null?void 0:o[0])==null?void 0:p.content)==null?void 0:f.parts)??[];if((g=m.find(s=>{var i;return((i=s.functionCall)==null?void 0:i.name)==="guide_page"}))==null?void 0:g.functionCall){if(n.push({role:"model",parts:m}),t=await e.guidePage(),!t||t.elements.length===0)return{taskGoal:e.taskGoal,steps:[],error:"No interactive elements were found on this page yet.",recovery:"rescan"};const s=t.elements.map(i=>({selector:i.selector,role:i.role,label:i.label,tagName:i.tagName,type:i.inputType,inViewport:i.inViewport,disabled:i.disabled,hasFileInput:i.hasFileInput}));n.push({role:"function",parts:[{functionResponse:{name:"guide_page",response:{url:t.url,title:t.title,elements:s}}}]});continue}const y=m.map(s=>s.text??"").join("").trim();if(!y)throw new Error("Empty response from Gemini");const r=S(y);if(!a&&r.sufficient===!1&&typeof r.clarifyingQuestion=="string"&&r.clarifyingQuestion.trim())return{taskGoal:e.taskGoal,steps:[],needsContext:!0,clarifyingQuestion:r.clarifyingQuestion.trim()};if(!t){if(t=await e.guidePage(),!t||t.elements.length===0)return{taskGoal:e.taskGoal,steps:[],error:"No interactive elements found on this page.",recovery:"rescan"};n.push({role:"model",parts:[{text:y}]}),n.push({role:"user",parts:[{text:`Before outputting steps, ground every selector strictly in the actual page elements returned below:
${JSON.stringify({url:t.url,title:t.title,elements:t.elements.map(s=>({selector:s.selector,label:s.label,tagName:s.tagName,role:s.role}))},null,2)}`}]});continue}const b=N(r.steps??[],t.elements);return b.length>0?{taskGoal:e.taskGoal,steps:b,...["high","medium","low"].includes(r.confidence??"")&&r.confidence?{confidence:r.confidence}:{},...typeof r.reason=="string"&&r.reason.trim()?{reason:r.reason.trim().slice(0,500)}:{}}:{taskGoal:e.taskGoal,steps:[],error:"Could not find matching interactive elements for this task on the page.",recovery:"rescan"}}catch{break}if(!h)break}return{taskGoal:e.taskGoal,steps:[],error:u.message,recovery:u.recovery}}function S(e){const a=e.replace(/^```(?:json)?\s*/i,"").replace(/```\s*$/i,"").trim(),t=a.indexOf("{"),c=a.lastIndexOf("}"),n=t!==-1&&c>t?a.slice(t,c+1):a;return JSON.parse(n)}function N(e,a){const t=new Map(a.map(n=>[n.selector,n])),c=[];for(const n of e){if(!n||typeof n.targetSelector!="string"||!n.hint)continue;const u=n.targetSelector.trim();let o=t.get(u);if(!o&&n.fallbackLabel){const f=n.fallbackLabel.trim().toLowerCase();f&&(o=a.find(g=>g.label.trim().toLowerCase()===f))}if(!o)continue;const p={targetSelector:o.selector,action:n.action||"click",hint:n.hint.slice(0,140),sensitivityClass:n.sensitivityClass||"normal"};if(o.label&&(p.fallbackLabel=o.label),n.errorRecovery!==void 0&&(p.errorRecovery=n.errorRecovery),c.push(p),c.length>=4)break}return c}function P(e,a,t){return`
You are PointWise, a step-by-step web navigation assistant.
User's goal: "${e||"Help the user complete their task"}"
Current URL: ${a||"unknown"}
Extra context already provided by user: ${t?"YES (do NOT ask another clarifying question; set sufficient=true)":"NO"}.

Process:
1. Call the \`guide_page\` tool to inspect the actual interactive elements on the page so you have full context before deciding.
2. Once you have the page elements from \`guide_page\`:
   - If extra context is NO and key details are still missing to pick the right steps (e.g. pass type, origin/destination, product name), return JSON with "sufficient": false and a single concise "clarifyingQuestion".
   - Otherwise, return JSON with "sufficient": true and 1 to 3 grounded "steps" using ONLY exact selectors copied verbatim from \`guide_page\`.

Return strictly valid JSON (no markdown fences) in your final message:
{
  "sufficient": true | false,
  "clarifyingQuestion": "<one concise question if sufficient is false>",
  "steps": [
    {
      "targetSelector": "<exact selector from guide_page elements>",
      "fallbackLabel": "<exact label from that element>",
      "action": "click" | "focus" | "scroll" | "file-upload" | "pause",
      "hint": "<clear, short instruction for the user, max 120 chars>",
      "errorRecovery": "<optional hint>",
      "sensitivityClass": "normal" | "captcha" | "otp" | "payment" | "legal"
    }
  ]
}

Rules:
- Never invent or guess CSS selectors. Only copy exact selectors returned by \`guide_page\`.
- Never ask users to share passwords, OTPs, or payment details.
`.trim()}export{P as b,w as g,L as r};
