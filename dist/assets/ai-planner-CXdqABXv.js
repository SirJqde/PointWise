import{p as x}from"./gemini-client-DK6J5Z0V.js";const w=["gemini-2.5-flash","gemini-2.0-flash"],G={functionDeclarations:[{name:"guide_page",description:"Inspects the currently open website's scrubbed interactive elements (buttons, links, inputs, forms) to gather context before deciding on clarifying questions or creating a grounded Plan of Action.",parameters:{type:"OBJECT",properties:{reason:{type:"STRING",description:"Brief reason why page context is needed to decide next steps."}},required:["reason"]}}]};async function E(r){var i,c,p,d;const n=!!r.contextProvided;let e=null;const t=[{role:"user",parts:[{text:N(r.taskGoal,r.pageUrl??"",n)}]}];let u="Unable to reach Gemini AI";for(const y of w){let b=!1;for(let k=0;k<3;k++)try{const o=await x({model:y,payload:{contents:t,tools:[G],generationConfig:{temperature:.15,maxOutputTokens:1024}},...r.apiKeyOverride?{apiKeyOverride:r.apiKeyOverride}:{},signal:AbortSignal.timeout(14e3)});if(o.status===404){u=`Model ${y} unavailable (404)`,b=!0;break}if(!o.ok){const a=await o.text().catch(()=>"");throw new Error(`Gemini API ${o.status}: ${a.slice(0,120)}`)}const g=await o.json(),m=((p=(c=(i=g==null?void 0:g.candidates)==null?void 0:i[0])==null?void 0:c.content)==null?void 0:p.parts)??[];if((d=m.find(a=>{var s;return((s=a.functionCall)==null?void 0:s.name)==="guide_page"}))==null?void 0:d.functionCall){if(t.push({role:"model",parts:m}),e=await r.guidePage(),!e||e.elements.length===0)return{taskGoal:r.taskGoal,steps:[],error:"No interactive elements were found on this page yet."};const a=e.elements.map(s=>({selector:s.selector,role:s.role,label:s.label,tagName:s.tagName,type:s.inputType,inViewport:s.inViewport,disabled:s.disabled,hasFileInput:s.hasFileInput}));t.push({role:"function",parts:[{functionResponse:{name:"guide_page",response:{url:e.url,title:e.title,elements:a}}}]});continue}const h=m.map(a=>a.text??"").join("").trim();if(!h)throw new Error("Empty response from Gemini");const f=O(h);if(!n&&f.sufficient===!1&&typeof f.clarifyingQuestion=="string"&&f.clarifyingQuestion.trim())return{taskGoal:r.taskGoal,steps:[],needsContext:!0,clarifyingQuestion:f.clarifyingQuestion.trim()};if(!e){if(e=await r.guidePage(),!e||e.elements.length===0)return{taskGoal:r.taskGoal,steps:[],error:"No interactive elements found on this page."};t.push({role:"model",parts:[{text:h}]}),t.push({role:"user",parts:[{text:`Before outputting steps, ground every selector strictly in the actual page elements returned below:
${JSON.stringify({url:e.url,title:e.title,elements:e.elements.map(a=>({selector:a.selector,label:a.label,tagName:a.tagName,role:a.role}))},null,2)}`}]});continue}const v=S(f.steps??[],e.elements);return v.length>0?{taskGoal:r.taskGoal,steps:v}:{taskGoal:r.taskGoal,steps:[],error:"Could not find matching interactive elements for this task on the page."}}catch(o){u=o instanceof Error?o.message:String(o);break}if(!b)break}return{taskGoal:r.taskGoal,steps:[],error:u}}function O(r){const n=r.replace(/^```(?:json)?\s*/i,"").replace(/```\s*$/i,"").trim(),e=n.indexOf("{"),l=n.lastIndexOf("}"),t=e!==-1&&l>e?n.slice(e,l+1):n;return JSON.parse(t)}function S(r,n){const e=new Map(n.map(t=>[t.selector,t])),l=[];for(const t of r){if(!t||typeof t.targetSelector!="string"||!t.hint)continue;const u=t.targetSelector.trim();let i=e.get(u);if(!i&&t.fallbackLabel){const p=t.fallbackLabel.trim().toLowerCase();p&&(i=n.find(d=>d.label.trim().toLowerCase()===p))}if(!i)continue;const c={targetSelector:i.selector,action:t.action||"click",hint:t.hint.slice(0,140),sensitivityClass:t.sensitivityClass||"normal"};if(i.label&&(c.fallbackLabel=i.label),t.errorRecovery!==void 0&&(c.errorRecovery=t.errorRecovery),l.push(c),l.length>=4)break}return l}function N(r,n,e){return`
You are PointWise, a step-by-step web navigation assistant.
User's goal: "${r||"Help the user complete their task"}"
Current URL: ${n||"unknown"}
Extra context already provided by user: ${e?"YES (do NOT ask another clarifying question; set sufficient=true)":"NO"}.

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
`.trim()}export{N as b,E as r};
