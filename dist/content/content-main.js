"use strict";(()=>{var ne=[/password/i,/passcode/i,/pin\b/i,/credit.?card/i,/card.?number/i,/cvv|cvc|csc/i,/expir/i,/otp/i,/one.?time/i,/verification.?code/i,/aadhaar|aadhar/i,/pan.?number/i,/ssn|social.?security/i,/passport.?number/i,/date.?of.?birth|dob\b/i],ie=[/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g,/(\+?\d[\s\-]?){9,13}/g,/\b\d{4}\s?\d{4}\s?\d{4}\b/g,/\b[A-Z]{5}\d{4}[A-Z]\b/g,/\b\d{3}-\d{2}-\d{4}\b/g],se="[REDACTED]";function Y(n,e){let t=`${n} ${e??""}`;return ne.some(i=>i.test(t))}function q(n){let e=n;for(let t of ie)e=e.replace(t,se);return e.length>120?e.slice(0,120)+"\u2026":e}var oe=100;function F(){let n=[],e=new Set,t=window.innerHeight||800,i=window.innerWidth||1280;document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="link"], [role="textbox"], [role="combobox"], [role="searchbox"], [role="menuitem"], [role="tab"], [tabindex]').forEach(a=>{if(a.closest("#pointwise-host")||!ae(a))return;let r=a.getBoundingClientRect();if(r.width<2||r.height<2)return;let u=re(a),d=a.name??"",f=a.type?.toLowerCase();if(Y(u,d)||f==="password"||f==="hidden")return;let p=a.tagName.toLowerCase();if(!u&&p!=="input"&&p!=="select"&&p!=="textarea")return;let b=de(a);if(!b||e.has(b))return;e.add(b);let L=r.bottom>=0&&r.right>=0&&r.top<=t&&r.left<=i,H=p==="input"||p==="button"||p==="select"||p==="textarea"||a.getAttribute("role")==="button",D=(L?10:0)+(H?5:0),M={selector:b,role:a.getAttribute("role")??p,label:q(u),tagName:p,rect:{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)},visible:!0,inViewport:L,disabled:a.disabled??!1,_priority:D},I=le(a);I&&(M.context=q(I)),p==="input"&&f&&(M.inputType=f),f==="file"&&(M.hasFileInput=!0),n.push(M)}),n.sort((a,r)=>r._priority-a._priority);let s=n.slice(0,oe).map(({_priority:a,...r})=>r);return{url:location.href,title:q(document.title),elements:s}}function ae(n){if(n.getAttribute("aria-hidden")==="true")return!1;let e=window.getComputedStyle(n);return e.display!=="none"&&e.visibility!=="hidden"&&parseFloat(e.opacity||"1")>.05}function re(n){let e=n.id,t=e?document.querySelector(`label[for="${CSS.escape(e)}"]`)?.textContent:void 0;return n.getAttribute("aria-label")?.trim()||n.getAttribute("placeholder")?.trim()||t?.trim()||n.getAttribute("title")?.trim()||n.value?.trim?.()||n.textContent?.replace(/\s+/g," ").trim().slice(0,80)||""}function le(n){let e=n.closest('form, section, dialog, nav, aside, fieldset, [role="dialog"], [role="region"], [role="form"]');if(!e)return"";let t=e.getAttribute("aria-label")?.trim();return t?t.slice(0,60):e.querySelector("h1, h2, h3, h4, legend")?.textContent?.replace(/\s+/g," ").trim().slice(0,60)??""}function U(n){try{return document.querySelectorAll(n).length===1}catch{return!1}}function ce(n,e){let t=e.replace(/\\/g,"\\\\").replace(/"/g,'\\"');return`[${n}="${t}"]`}function de(n){if(n.id){let e=`#${CSS.escape(n.id)}`;if(U(e))return e}for(let e of["data-testid","aria-label","name","placeholder"]){let t=n.getAttribute(e);if(t&&t.length<80){let i=`${n.tagName.toLowerCase()}${ce(e,t)}`;if(U(i))return i}}return ue(n)}function ue(n){let e=[],t=n;for(;t&&t.tagName.toLowerCase()!=="html";){if(t.id){let d=`#${CSS.escape(t.id)}`;if(U(d)){e.unshift(d);break}}let i=t.parentElement,s=t.tagName.toLowerCase();if(!i){e.unshift(s);break}let a=t.tagName,r=Array.from(i.children).filter(d=>d.tagName===a),u=r.indexOf(t)+1;e.unshift(r.length>1?`${s}:nth-of-type(${u})`:s),t=i}return e.join(" > ")}var pe=[{class:"captcha",patterns:[/captcha/i,/challenge/i,/prove.*human/i],iframeSrcPatterns:[/recaptcha/i,/hcaptcha\.com/i,/turnstile\.cloudflare\.com/i,/altcha\.org/i]},{class:"otp",patterns:[/one.?time/i,/\botp\b/i,/verification.?code/i,/auth.*code/i]},{class:"payment",patterns:[/credit.?card/i,/card.?number/i,/cvv|cvc/i,/upi\b/i,/pay now/i],iframeSrcPatterns:[/stripe\.com/i,/razorpay\.com/i,/braintreegateway\.com/i,/paypal\.com/i,/payu\./i]},{class:"legal",patterns:[/i agree/i,/terms.*condition/i,/declaration/i,/i hereby/i,/consent/i]}];function Z(n,e,t=[]){let i=`${n} ${e}`.toLowerCase();for(let s of pe){let a=s.patterns.some(u=>u.test(i)),r=s.iframeSrcPatterns?.some(u=>t.some(d=>u.test(d)))??!1;if(a||r)return s.class}return"normal"}var he={en:["Step preview","High","Medium","Low","Why this step?","I\u2019m Lost","Language","Voice input","Use goal","Paused","Target unavailable","Listening\u2026","Voice unavailable. Type your goal instead.","Goal","Confidence","Requesting guidance\u2026","Could not update guidance. Try again."],hi:["\u091A\u0930\u0923 \u0915\u093E \u092A\u0942\u0930\u094D\u0935\u093E\u0935\u0932\u094B\u0915\u0928","\u0909\u091A\u094D\u091A","\u092E\u0927\u094D\u092F\u092E","\u0915\u092E","\u092F\u0939 \u091A\u0930\u0923 \u0915\u094D\u092F\u094B\u0902?","\u092E\u0941\u091D\u0947 \u092E\u0926\u0926 \u091A\u093E\u0939\u093F\u090F","\u092D\u093E\u0937\u093E","\u092C\u094B\u0932\u0915\u0930 \u0932\u093F\u0916\u0947\u0902","\u0932\u0915\u094D\u0937\u094D\u092F \u0907\u0938\u094D\u0924\u0947\u092E\u093E\u0932 \u0915\u0930\u0947\u0902","\u0930\u0941\u0915\u093E \u0939\u0941\u0906","\u0932\u0915\u094D\u0937\u094D\u092F \u0924\u0924\u094D\u0935 \u0909\u092A\u0932\u092C\u094D\u0927 \u0928\u0939\u0940\u0902 \u0939\u0948","\u0938\u0941\u0928 \u0930\u0939\u093E \u0939\u0948\u2026","\u0906\u0935\u093E\u091C\u093C \u0909\u092A\u0932\u092C\u094D\u0927 \u0928\u0939\u0940\u0902 \u0939\u0948\u0964 \u0905\u092A\u0928\u093E \u0932\u0915\u094D\u0937\u094D\u092F \u0932\u093F\u0916\u0947\u0902\u0964","\u0932\u0915\u094D\u0937\u094D\u092F","\u0935\u093F\u0936\u094D\u0935\u093E\u0938 \u0938\u094D\u0924\u0930","\u092E\u093E\u0930\u094D\u0917\u0926\u0930\u094D\u0936\u0928 \u092E\u093E\u0901\u0917\u093E \u091C\u093E \u0930\u0939\u093E \u0939\u0948\u2026","\u092E\u093E\u0930\u094D\u0917\u0926\u0930\u094D\u0936\u0928 \u0905\u092A\u0921\u0947\u091F \u0928\u0939\u0940\u0902 \u0939\u0941\u0906\u0964 \u092B\u093F\u0930 \u0915\u094B\u0936\u093F\u0936 \u0915\u0930\u0947\u0902\u0964"],kn:["\u0CB9\u0C82\u0CA4\u0CA6 \u0CAE\u0CC1\u0CA8\u0CCD\u0CA8\u0CCB\u0C9F","\u0CB9\u0CC6\u0C9A\u0CCD\u0C9A\u0CC1","\u0CAE\u0CA7\u0CCD\u0CAF\u0CAE","\u0C95\u0CA1\u0CBF\u0CAE\u0CC6","\u0C88 \u0CB9\u0C82\u0CA4 \u0C8F\u0C95\u0CC6?","\u0CA8\u0CA8\u0C97\u0CC6 \u0CB8\u0CB9\u0CBE\u0CAF \u0CAC\u0CC7\u0C95\u0CC1","\u0CAD\u0CBE\u0CB7\u0CC6","\u0CA7\u0CCD\u0CB5\u0CA8\u0CBF \u0C87\u0CA8\u0CCD\u200C\u0CAA\u0CC1\u0C9F\u0CCD","\u0C97\u0CC1\u0CB0\u0CBF \u0CAC\u0CB3\u0CB8\u0CBF","\u0CB5\u0CBF\u0CB0\u0CBE\u0CAE","\u0C97\u0CC1\u0CB0\u0CBF \u0C85\u0C82\u0CB6 \u0CB2\u0CAD\u0CCD\u0CAF\u0CB5\u0CBF\u0CB2\u0CCD\u0CB2","\u0C86\u0CB2\u0CBF\u0CB8\u0CC1\u0CA4\u0CCD\u0CA4\u0CBF\u0CA6\u0CC6\u2026","\u0CA7\u0CCD\u0CB5\u0CA8\u0CBF \u0CB2\u0CAD\u0CCD\u0CAF\u0CB5\u0CBF\u0CB2\u0CCD\u0CB2. \u0CA8\u0CBF\u0CAE\u0CCD\u0CAE \u0C97\u0CC1\u0CB0\u0CBF\u0CAF\u0CA8\u0CCD\u0CA8\u0CC1 \u0C9F\u0CC8\u0CAA\u0CCD \u0CAE\u0CBE\u0CA1\u0CBF.","\u0C97\u0CC1\u0CB0\u0CBF","\u0CB5\u0CBF\u0CB6\u0CCD\u0CB5\u0CBE\u0CB8 \u0CAE\u0C9F\u0CCD\u0C9F","\u0CAE\u0CBE\u0CB0\u0CCD\u0C97\u0CA6\u0CB0\u0CCD\u0CB6\u0CA8 \u0C95\u0CC7\u0CB3\u0CB2\u0CBE\u0C97\u0CC1\u0CA4\u0CCD\u0CA4\u0CBF\u0CA6\u0CC6\u2026","\u0CAE\u0CBE\u0CB0\u0CCD\u0C97\u0CA6\u0CB0\u0CCD\u0CB6\u0CA8 \u0CA8\u0CB5\u0CC0\u0C95\u0CB0\u0CBF\u0CB8\u0CB2\u0CBE\u0C97\u0CB2\u0CBF\u0CB2\u0CCD\u0CB2. \u0CAE\u0CA4\u0CCD\u0CA4\u0CC6 \u0CAA\u0CCD\u0CB0\u0CAF\u0CA4\u0CCD\u0CA8\u0CBF\u0CB8\u0CBF."],ta:["\u0BAA\u0B9F\u0BBF \u0BAE\u0BC1\u0BA9\u0BCD\u0BA9\u0BCB\u0B9F\u0BCD\u0B9F\u0BAE\u0BCD","\u0B85\u0BA4\u0BBF\u0B95\u0BAE\u0BCD","\u0BA8\u0B9F\u0BC1\u0BA4\u0BCD\u0BA4\u0BB0\u0BAE\u0BCD","\u0B95\u0BC1\u0BB1\u0BC8\u0BB5\u0BC1","\u0B87\u0BA8\u0BCD\u0BA4\u0BAA\u0BCD \u0BAA\u0B9F\u0BBF \u0B8F\u0BA9\u0BCD?","\u0B8E\u0BA9\u0B95\u0BCD\u0B95\u0BC1 \u0B89\u0BA4\u0BB5\u0BBF \u0BA4\u0BC7\u0BB5\u0BC8","\u0BAE\u0BCA\u0BB4\u0BBF","\u0B95\u0BC1\u0BB0\u0BB2\u0BCD \u0B89\u0BB3\u0BCD\u0BB3\u0BC0\u0B9F\u0BC1","\u0B87\u0BB2\u0B95\u0BCD\u0B95\u0BC8\u0BAA\u0BCD \u0BAA\u0BAF\u0BA9\u0BCD\u0BAA\u0B9F\u0BC1\u0BA4\u0BCD\u0BA4\u0BB5\u0BC1\u0BAE\u0BCD","\u0B87\u0B9F\u0BC8\u0BA8\u0BBF\u0BB1\u0BC1\u0BA4\u0BCD\u0BA4\u0BAE\u0BCD","\u0B87\u0BB2\u0B95\u0BCD\u0B95\u0BC1 \u0B95\u0BBF\u0B9F\u0BC8\u0B95\u0BCD\u0B95\u0BB5\u0BBF\u0BB2\u0BCD\u0BB2\u0BC8","\u0B95\u0BC7\u0B9F\u0BCD\u0B95\u0BBF\u0BB1\u0BA4\u0BC1\u2026","\u0B95\u0BC1\u0BB0\u0BB2\u0BCD \u0BB5\u0B9A\u0BA4\u0BBF \u0B95\u0BBF\u0B9F\u0BC8\u0B95\u0BCD\u0B95\u0BB5\u0BBF\u0BB2\u0BCD\u0BB2\u0BC8. \u0B87\u0BB2\u0B95\u0BCD\u0B95\u0BC8\u0BA4\u0BCD \u0BA4\u0B9F\u0BCD\u0B9F\u0B9A\u0BCD\u0B9A\u0BC1 \u0B9A\u0BC6\u0BAF\u0BCD\u0BAF\u0BB5\u0BC1\u0BAE\u0BCD.","\u0B87\u0BB2\u0B95\u0BCD\u0B95\u0BC1","\u0BA8\u0BAE\u0BCD\u0BAA\u0BBF\u0B95\u0BCD\u0B95\u0BC8 \u0BA8\u0BBF\u0BB2\u0BC8","\u0BB5\u0BB4\u0BBF\u0B95\u0BBE\u0B9F\u0BCD\u0B9F\u0BB2\u0BCD \u0B95\u0BCB\u0BB0\u0BAA\u0BCD\u0BAA\u0B9F\u0BC1\u0B95\u0BBF\u0BB1\u0BA4\u0BC1\u2026","\u0BB5\u0BB4\u0BBF\u0B95\u0BBE\u0B9F\u0BCD\u0B9F\u0BB2\u0BC8\u0BAA\u0BCD \u0BAA\u0BC1\u0BA4\u0BC1\u0BAA\u0BCD\u0BAA\u0BBF\u0B95\u0BCD\u0B95 \u0BAE\u0BC1\u0B9F\u0BBF\u0BAF\u0BB5\u0BBF\u0BB2\u0BCD\u0BB2\u0BC8. \u0BAE\u0BC0\u0BA3\u0BCD\u0B9F\u0BC1\u0BAE\u0BCD \u0BAE\u0BC1\u0BAF\u0BB2\u0BB5\u0BC1\u0BAE\u0BCD."]};function K(n,e,t){let[i,s,a,r,u,d,f,p,b,L,H,D,M,I,G,R,$]=he[e.language],S=document.createElement("section");S.className="pw-guidance-preview",S.lang=e.language;for(let g of["click","keydown","submit","change"])S.addEventListener(g,m=>m.stopPropagation());let z=document.createElement("h2");z.textContent=i;let A=document.createElement("span");A.className="pw-guidance-confidence",e.confidence&&(A.dataset.confidence=e.confidence,A.textContent=G+" \xB7 "+{high:s,medium:a,low:r}[e.confidence]);let B=document.createElement("p"),P=n.steps[0],o=!!(e.pauseReason||P?.action==="pause"||P&&P.sensitivityClass!=="normal");if(B.textContent=o?[L,e.pauseReason||P?.hint].filter(Boolean).join(" \xB7 "):P?.hint??n.error??n.clarifyingQuestion??n.taskGoal,S.append(z),e.confidence&&S.append(A),S.append(B),!e.target?.isConnected&&!o&&P){let g=document.createElement("p");g.textContent=H,S.append(g)}if(e.reason){let g=document.createElement("details"),m=document.createElement("summary");m.textContent=u;let C=document.createElement("p");C.textContent=e.reason,g.append(m,C),S.append(g)}let c=document.createElement("div");c.className="pw-actions";let l=document.createElement("button");l.type="button",l.className="pw-btn pw-btn-primary",l.textContent=d,l.addEventListener("click",()=>{V(t.onLost)});let h=document.createElement("select");h.setAttribute("aria-label",f);let y={en:"English",hi:"\u0939\u093F\u0928\u094D\u0926\u0940",kn:"\u0C95\u0CA8\u0CCD\u0CA8\u0CA1",ta:"\u0BA4\u0BAE\u0BBF\u0BB4\u0BCD"};for(let[g,m]of Object.entries(y)){let C=document.createElement("option");C.value=g,C.textContent=m,h.append(C)}h.value=e.language,h.addEventListener("change",()=>{let g=h.value;h.value=e.language,g!==e.language&&V(()=>t.onLanguage(g))}),c.append(l,h);let E=document.createElement("form");E.className="pw-goal-form";let w=document.createElement("input");w.className="pw-input",w.required=!0,w.setAttribute("aria-label",I),w.placeholder=I;let v=document.createElement("button");v.className="pw-btn",v.textContent=b,E.addEventListener("submit",g=>{g.preventDefault();let m=w.value.trim();m&&V(()=>t.onGoal(m))});let x=document.createElement("button");x.type="button",x.className="pw-btn",x.textContent=p;let T=document.createElement("p");T.setAttribute("role","status");let O=!1,_=!1;async function V(g){if(O||_)return;O=!0;let m=[l,h,v];m.forEach(C=>{C.disabled=!0}),T.textContent=R;try{if(await g())return}catch{}_||(T.textContent=$,m.forEach(C=>{C.disabled=!1}),O=!1)}let j=window,N;return x.addEventListener("click",()=>{let g=j.SpeechRecognition??j.webkitSpeechRecognition;if(!g){T.textContent=M;return}let m=new g;N=m,m.lang={en:"en-IN",hi:"hi-IN",kn:"kn-IN",ta:"ta-IN"}[e.language],m.onresult=C=>{w.value=C.results[0]?.[0]?.transcript??"",T.textContent="",w.focus()},m.onerror=()=>{T.textContent=M},m.onend=()=>{x.disabled=!1,T.textContent===D&&(T.textContent="")},T.textContent=D,x.disabled=!0;try{m.start()}catch{x.disabled=!1,T.textContent=M}}),E.append(w,x,v),S.append(c,E,T),{panel:S,dispose(){_=!0,N&&(N.onresult=N.onerror=N.onend=null,N.abort())}}}var W=class{shadow;cursor;cursorDialogue;card;miniDock;highlight;tag;state="idle";currentTarget=null;hasPlacedCursor=!1;resizeObserver;scrollRafId=null;userMouseX;userMouseY;confirmHandlers=[];cancelHandlers=[];nextHandlers=[];planHandlers=[];rescanHandlers=[];dismissHandlers=[];contextHandlers=[];lostHandlers=[];languageHandlers=[];goalHandlers=[];disposePreview;boundSyncPosition;boundMouseTrack;constructor(){document.getElementById("pointwise-host")?.remove(),this.userMouseX=Math.round((window.innerWidth||1e3)*.5),this.userMouseY=Math.round((window.innerHeight||700)*.35);let e=document.createElement("div");e.setAttribute("id","pointwise-host"),e.style.cssText="all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;",document.body.appendChild(e),this.shadow=e.attachShadow({mode:"closed"}),this.shadow.innerHTML=fe,this.cursor=this.shadow.querySelector("#pw-cursor"),this.cursorDialogue=this.shadow.querySelector("#pw-cursor-dialogue"),this.card=this.shadow.querySelector("#pw-card"),this.miniDock=this.shadow.querySelector("#pw-mini-dock"),this.highlight=this.shadow.querySelector("#pw-highlight"),this.tag=this.shadow.querySelector("#pw-tag"),this.boundSyncPosition=()=>this.syncPosition(),this.boundMouseTrack=t=>this.handleMouseTrack(t),window.addEventListener("scroll",this.boundSyncPosition,{capture:!0,passive:!0}),window.addEventListener("resize",this.boundSyncPosition,{passive:!0}),document.addEventListener("mousemove",this.boundMouseTrack,{capture:!0,passive:!0}),document.addEventListener("mousedown",this.boundMouseTrack,{capture:!0,passive:!0}),this.resizeObserver=new ResizeObserver(()=>this.syncPosition()),this.card.addEventListener("click",t=>{let i=t.target.closest("[data-pw-action]");if(!i)return;t.stopPropagation();let s=i.dataset.pwAction;if(s==="confirm")this.userMouseX=t.clientX,this.userMouseY=t.clientY,this.card.style.display="none",this.confirmHandlers.forEach(a=>a());else if(s==="cancel")this.withdraw(),this.cancelHandlers.forEach(a=>a());else if(s==="rescan")this.rescanHandlers.forEach(a=>a());else if(s==="dismiss")this.withdraw(),this.dismissHandlers.forEach(a=>a());else if(s==="next")this.card.style.display="none",this.nextHandlers.forEach(a=>a());else if(s==="submit-context"){let r=this.card.querySelector("#pw-inline-context")?.value.trim()??"";this.contextHandlers.forEach(u=>u(r))}}),this.card.addEventListener("keydown",t=>{if(t.key==="Enter"){let i=t.target.closest("#pw-inline-context");i&&(t.preventDefault(),this.contextHandlers.forEach(s=>s(i.value.trim())))}}),this.miniDock.addEventListener("click",t=>{let i=t.target.closest("[data-pw-action]");if(!i)return;t.stopPropagation();let s=i.dataset.pwAction;s==="next"&&this.nextHandlers.forEach(a=>a()),s==="plan"&&this.planHandlers.forEach(a=>a()),s==="rescan"&&this.rescanHandlers.forEach(a=>a()),s==="dismiss"&&(this.withdraw(),this.dismissHandlers.forEach(a=>a()))})}onConfirm(e){this.confirmHandlers.push(e)}onCancel(e){this.cancelHandlers.push(e)}onNext(e){this.nextHandlers.push(e)}onPlan(e){this.planHandlers.push(e)}onRescan(e){this.rescanHandlers.push(e)}onDismiss(e){this.dismissHandlers.push(e)}onContextSubmit(e){this.contextHandlers.push(e)}onLost(e){this.lostHandlers.push(e)}onLanguage(e){this.languageHandlers.push(e)}onGoal(e){this.goalHandlers.push(e)}show(e,t){this.withdraw();let i=e.steps[0],s=t.target;s?.isConnected&&i?.sensitivityClass==="normal"&&i.action!=="pause"&&!t.pauseReason&&(this.pointAtElement(s,{hint:i.hint,action:i.action,...t.confidence?{confidence:t.confidence}:{},...t.stepIndex!==void 0?{stepIndex:t.stepIndex}:{},...t.totalSteps!==void 0?{totalSteps:t.totalSteps}:{}}),this.cursorDialogue.style.display="none");let a=K(e,t,{onLost:()=>this.lostHandlers[0]?.()??Promise.resolve(!1),onLanguage:r=>this.languageHandlers[0]?.(r)??Promise.resolve(!1),onGoal:r=>this.goalHandlers[0]?.(r)??Promise.resolve(!1)});this.disposePreview=a.dispose,this.card.replaceChildren(a.panel),this.card.style.display="block",this.positionCardAtCursor()}showScanning(){this.clearTargetVisuals(),this.card.style.display="none",this.miniDock.style.display="none",this.state="scanning",this.cursorDialogue.innerHTML=`
      <div class="pw-cd-head">
        <span class="pw-brand">\u2B21 POINTWISE</span>
        <span class="pw-pill">ANALYSING</span>
      </div>
      <div class="pw-scanning">
        <span class="pw-scan-dot"></span>
        Preparing AI plan\u2026
      </div>
    `,this.cursorDialogue.style.display="block",this.positionCursorDialogue(this.userMouseX,this.userMouseY)}showContextWaiting(e,t){this.clearTargetVisuals(),this.cursorDialogue.style.display="none",this.miniDock.style.display="none",this.state="context",t?this.card.innerHTML=`
        <div class="pw-head">
          <span class="pw-brand">\u2B21 POINTWISE</span>
          <span class="pw-pill">CONTEXT NEEDED</span>
        </div>
        <div class="pw-hint">Please answer the follow-up question in the PointWise popup:</div>
        <div class="pw-subnote">${k(e)}</div>
      `:this.card.innerHTML=`
        <div class="pw-head">
          <span class="pw-brand">\u2B21 POINTWISE</span>
          <span class="pw-pill">MORE DETAILS</span>
        </div>
        <div class="pw-hint">${k(e)}</div>
        <input id="pw-inline-context" class="pw-input" type="text" placeholder="Type details and press Enter\u2026" />
        <div class="pw-actions">
          <button class="pw-btn pw-btn-primary" data-pw-action="submit-context">Continue \u25B6</button>
          <button class="pw-btn" data-pw-action="cancel">Cancel</button>
        </div>
      `,this.card.style.display="block",this.positionCardAtCursor(),t||setTimeout(()=>{this.card.querySelector("#pw-inline-context")?.focus()},30)}showPlanConfirmation(e,t){t?.preserveTarget||(this.clearTargetVisuals(),this.miniDock.style.display="none"),this.cursorDialogue.style.display="none",this.state=t?.preserveTarget?"active":"confirm";let i=e.steps.map((u,d)=>`
        <li class="pw-plan-item">
          <span class="pw-plan-num">${d+1}</span>
          <span class="pw-plan-text">${k(u.hint)} <span class="pw-subnote">[${k(X(u.action))}]</span></span>
        </li>`).join(""),s=e.confidence?`${e.confidence.toUpperCase()} CONFIDENCE`:"PLAN OF ACTION",a=e.plannerSource==="gemini-fallback"?"Proxy Gemini Fallback":"Local SLM",r=e.reason?`<div class="pw-subnote">${k(e.reason)}</div>`:"";this.card.innerHTML=`
      <div class="pw-head">
        <span class="pw-brand">\u2B21 POINTWISE</span>
        <span class="pw-pill">${k(s)} \xB7 ${k(a)}</span>
      </div>
      <div class="pw-plan-goal">${k(e.taskGoal||"Task Guidance")}</div>
      ${r}
      <ol class="pw-plan-list">${i}</ol>
      <div class="pw-confirm-ask">${t?.preserveTarget?"Step is highlighted on the page.":`Confirm to highlight Step 1${e.steps.length>1?` of ${e.steps.length}`:""} and begin?`}</div>
      <div class="pw-actions">
        <button class="pw-btn pw-btn-primary" data-pw-action="confirm">${t?.preserveTarget?"Resume Highlight \u25B6":"Confirm &amp; Continue \u25B6"}</button>
        <button class="pw-btn" data-pw-action="cancel">Hide</button>
      </div>
    `,this.card.style.display="block",t?.preserveTarget?(this.card.style.left="16px",this.card.style.top="16px"):this.positionCardAtCursor()}async pointAtElement(e,t){this.currentTarget&&this.resizeObserver.unobserve(this.currentTarget),this.currentTarget=e,this.resizeObserver.observe(e),this.card.style.display="none";let i=e.getBoundingClientRect(),s=i.top<40||i.bottom>window.innerHeight-40||i.left<0||i.right>window.innerWidth;s&&e.scrollIntoView({behavior:"smooth",block:"center",inline:"nearest"}),this.state="active",this.renderCursorDialogue(t),this.renderMiniDock(t),this.renderTargetVisuals(e,t),s&&this.startSmoothScrollTracking()}async pointAt(e,t){let i=null;try{i=document.querySelector(e)}catch{i=null}if(!i){this.showNotice(t.error??"Could not locate the expected element.",!0);return}await this.pointAtElement(i,t)}showNotice(e,t=!1,i=!1,s="Re-scan"){this.clearTargetVisuals(),this.cursorDialogue.style.display="none",this.miniDock.style.display="none",this.state="idle",this.card.innerHTML=`
      <div class="pw-head">
        <span class="pw-brand">\u2B21 POINTWISE</span>
        <span class="pw-pill ${t?"pw-pill-err":""}">${t?"NOTICE":"DONE"}</span>
      </div>
      <div class="${t?"pw-error":"pw-hint"}">${k(e)}</div>
      <div class="pw-actions">
        <button class="pw-btn pw-btn-primary" data-pw-action="rescan">${k(s)} \u21BB</button>
        ${i?'<button class="pw-btn" data-pw-action="next">Skip step</button>':""}
        <button class="pw-btn" data-pw-action="dismiss">Hide</button>
      </div>
    `,this.card.style.display="block",this.positionCardAtCursor()}showPauseBanner(e){this.clearTargetVisuals(),this.cursorDialogue.style.display="none",this.miniDock.style.display="none",this.state="paused",this.card.innerHTML=ge(e),this.card.style.display="block",this.positionCardAtCursor()}withdraw(){this.clearTargetVisuals(),this.cursorDialogue.style.display="none",this.card.style.display="none",this.miniDock.style.display="none",this.state="withdrawn"}destroy(){this.disposePreview?.(),this.scrollRafId!==null&&cancelAnimationFrame(this.scrollRafId),this.resizeObserver.disconnect(),window.removeEventListener("scroll",this.boundSyncPosition,{capture:!0}),window.removeEventListener("resize",this.boundSyncPosition),document.removeEventListener("mousemove",this.boundMouseTrack,{capture:!0}),document.removeEventListener("mousedown",this.boundMouseTrack,{capture:!0}),this.shadow.host.remove()}clearTargetVisuals(){this.disposePreview?.(),this.disposePreview=void 0,this.currentTarget&&(this.resizeObserver.unobserve(this.currentTarget),this.currentTarget=null),this.cursor.style.display="none",this.highlight.style.display="none",this.tag.style.display="none"}renderTargetVisuals(e,t){let i=e.getBoundingClientRect();if(i.width<=0||i.height<=0)return;let s=5,a=Math.max(2,i.left-s),r=Math.max(2,i.top-s),u=i.width+s*2,d=i.height+s*2;if(this.highlight.style.left=`${a}px`,this.highlight.style.top=`${r}px`,this.highlight.style.width=`${u}px`,this.highlight.style.height=`${d}px`,this.highlight.style.display="block",t){let L=(t.stepIndex??0)+1,H=X(t.action);this.tag.textContent=`STEP ${L} \u2022 ${H}`}let f=r>28?r-24:r+d+6;this.tag.style.left=`${Math.min(a,Math.max(8,window.innerWidth-160))}px`,this.tag.style.top=`${f}px`,this.tag.style.display="block";let p=i.left+Math.min(i.width*.72,Math.max(i.width-14,i.width*.5)),b=i.top+Math.min(i.height*.68,Math.max(i.height-8,i.height*.5));this.moveGhostCursorTo(p,b)}moveGhostCursorTo(e,t){let i=Math.round(e-5),s=Math.round(t-3);if(!this.hasPlacedCursor){let a=Math.max(24,this.userMouseX),r=Math.max(24,this.userMouseY);this.cursor.style.display="block",this.cursor.style.transform=`translate(${a}px, ${r}px)`,this.cursor.style.opacity="0",this.cursor.getBoundingClientRect(),this.hasPlacedCursor=!0}this.cursor.style.display="block",this.cursor.style.opacity="1",this.cursor.style.transform=`translate(${i}px, ${s}px)`}renderCursorDialogue(e){let t=(e.stepIndex??0)+1,i=e.totalSteps??1,s=X(e.action),a=e.confidence==="low"?" \xB7 BEST GUESS":"";this.cursorDialogue.innerHTML=`
      <div class="pw-cd-head">
        <span class="pw-brand">\u2B21 POINTWISE</span>
        <span class="pw-pill">STEP ${t}/${i} \xB7 ${s}${a}</span>
      </div>
      <div class="pw-cd-hint">${k(e.hint)}</div>
      <div class="pw-cd-sub">Act on the highlighted element to continue</div>
    `,this.cursorDialogue.style.display="block",this.positionCursorDialogue(this.userMouseX,this.userMouseY)}renderMiniDock(e){let t=(e.stepIndex??0)+1,i=e.totalSteps??1,s=t>=i;this.miniDock.innerHTML=`
      <span class="pw-dock-label">Step ${t}/${i}</span>
      <button class="pw-btn pw-btn-primary pw-btn-sm" data-pw-action="next">${s?"Done \u21BB":"Next \u2192"}</button>
      <button class="pw-btn pw-btn-sm" data-pw-action="plan">Plan</button>
      <button class="pw-btn pw-btn-sm" data-pw-action="rescan">Re-scan</button>
      <button class="pw-btn pw-btn-sm" data-pw-action="dismiss">Hide</button>
    `,this.miniDock.style.display="flex"}positionCursorDialogue(e,t){let i=this.cursorDialogue.offsetWidth||268,s=this.cursorDialogue.offsetHeight||86,a=window.innerWidth||1280,r=window.innerHeight||800,u=e+18,d=t+20;u+i+12>a&&(u=Math.max(8,e-i-14)),d+s+12>r&&(d=Math.max(8,t-s-14)),this.cursorDialogue.style.transform=`translate3d(${Math.round(u)}px, ${Math.round(d)}px, 0)`}positionCardAtCursor(){let e=this.card.offsetWidth||336,t=this.card.offsetHeight||220,i=window.innerWidth||1280,s=window.innerHeight||800,a=this.userMouseX+16,r=this.userMouseY+16;a+e+16>i&&(a=Math.max(12,i-e-18)),r+t+16>s&&(r=Math.max(12,s-t-18)),this.card.style.left=`${Math.round(a)}px`,this.card.style.top=`${Math.round(r)}px`}handleMouseTrack(e){this.userMouseX=e.clientX,this.userMouseY=e.clientY,(this.state==="scanning"||this.state==="active")&&this.positionCursorDialogue(e.clientX,e.clientY)}syncPosition(){if(!(this.state!=="active"||!this.currentTarget)){if(!this.currentTarget.isConnected){this.clearTargetVisuals();return}this.renderTargetVisuals(this.currentTarget)}}startSmoothScrollTracking(){this.scrollRafId!==null&&cancelAnimationFrame(this.scrollRafId);let e=performance.now(),t=()=>{this.syncPosition(),performance.now()-e<650&&this.state==="active"?this.scrollRafId=requestAnimationFrame(t):this.scrollRafId=null};this.scrollRafId=requestAnimationFrame(t)}};function X(n){return n==="focus"?"ENTER":n==="file-upload"?"UPLOAD":n==="scroll"?"SCROLL":"CLICK"}var fe=`
<style>
  :host { all: initial; }

  /* \u2500\u2500 Ghost Cursor \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */
  #pw-cursor {
    position: fixed;
    top: 0; left: 0;
    width: 30px; height: 30px;
    pointer-events: none;
    transition: transform 460ms cubic-bezier(.22,1,.36,1), opacity 180ms ease;
    z-index: 2147483647;
    filter: drop-shadow(0 2px 4px rgba(15, 23, 42, .28));
    display: none;
    opacity: 0;
    will-change: transform, opacity;
  }

  /* \u2500\u2500 Element Highlight Ring \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */
  #pw-highlight {
    position: fixed;
    pointer-events: none;
    z-index: 2147483644;
    border-radius: 8px;
    display: none;
    border: 2.5px solid #1d4ed8;
    background: rgba(29, 78, 216, 0.12);
    box-shadow: 0 0 0 2px white, 0 0 0 5px rgba(29, 78, 216, .28);
    animation: pw-ring-pulse 1.8s ease-in-out infinite;
  }
  @keyframes pw-ring-pulse {
    0%, 100% { box-shadow: 0 0 0 2px white, 0 0 0 5px rgba(29, 78, 216, .28); }
    50%      { box-shadow: 0 0 0 2px white, 0 0 0 9px rgba(29, 78, 216, .12); }
  }

  /* \u2500\u2500 Floating Step Tag over Target Element \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */
  #pw-tag {
    position: fixed;
    pointer-events: none;
    z-index: 2147483645;
    display: none;
    background: #1d4ed8;
    color: #f4f7fc;
    font: 700 10px/1.2 "Segoe UI", system-ui, sans-serif;
    letter-spacing: 0.08em;
    padding: 4px 8px;
    border-radius: 5px;
    border: 1px solid rgba(255, 255, 255, 0.22);
    box-shadow: 0 2px 8px rgba(15, 23, 42, .18);
    white-space: nowrap;
  }

  /* \u2500\u2500 Cursor-Attached Action Dialogue Box \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */
  #pw-cursor-dialogue {
    position: fixed;
    top: 0; left: 0;
    width: 268px;
    max-width: calc(100vw - 24px);
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    padding: 10px 12px;
    font: 12.5px/1.45 "Segoe UI", system-ui, sans-serif;
    color: #0f172a;
    box-shadow:
      0 8px 24px rgba(15, 23, 42, .16);
    display: none;
    z-index: 2147483647;
    pointer-events: none;
    will-change: transform;
  }
  .pw-cd-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-bottom: 6px;
    padding-bottom: 5px;
    border-bottom: 1px solid #e2e8f0;
  }
  .pw-cd-hint {
    font-size: 12.5px;
    font-weight: 600;
    color: #0f172a;
    line-height: 1.4;
  }
  .pw-cd-sub {
    margin-top: 5px;
    font-size: 10.5px;
    color: #64748b;
  }

  /* \u2500\u2500 Anchored Plan / Context Card (interactive) \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */
  #pw-card {
    position: fixed;
    top: 80px; left: 80px;
    width: 336px;
    max-width: calc(100vw - 24px);
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    padding: 13px 15px;
    font: 13px/1.5 "Segoe UI", system-ui, sans-serif;
    color: #0f172a;
    box-shadow:
      0 12px 30px rgba(15, 23, 42, .16);
    display: none;
    z-index: 2147483647;
    pointer-events: auto;
  }

  /* \u2500\u2500 Corner Mini Dock (Next / Re-scan / Hide) \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */
  #pw-mini-dock {
    position: fixed;
    bottom: 16px; right: 16px;
    display: none;
    align-items: center;
    gap: 6px;
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-radius: 10px;
    padding: 6px 8px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, .14);
    z-index: 2147483646;
    pointer-events: auto;
    font: 11px/1 "Segoe UI", system-ui, sans-serif;
  }
  .pw-dock-label {
    color: #1e40af;
    font-weight: 700;
    font-size: 11px;
    padding: 0 4px;
  }

  /* \u2500\u2500 Shared typography & buttons \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */
  .pw-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
    padding-bottom: 7px;
    border-bottom: 1px solid #e2e8f0;
  }
  .pw-brand {
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.11em;
    color: #1e40af;
  }
  .pw-pill {
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: #334155;
    background: #f1f5f9;
    border: 1px solid #cbd5e1;
    padding: 2px 7px;
    border-radius: 99px;
  }
  .pw-pill-err {
    color: #991b1b;
    background: rgba(229, 108, 130, 0.16);
    border-color: rgba(229, 108, 130, 0.45);
  }

  .pw-plan-goal {
    font-size: 11.5px;
    color: #64748b;
    margin-bottom: 9px;
  }
  .pw-plan-list {
    list-style: none;
    margin: 0 0 10px 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .pw-plan-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    background: #f1f5f9;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    padding: 7px 9px;
  }
  .pw-plan-num {
    width: 18px; height: 18px;
    border-radius: 50%;
    background: #1d4ed8;
    color: #f4f7fc;
    font-size: 10.5px;
    font-weight: 800;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-top: 1px;
  }
  .pw-plan-text {
    font-size: 12px;
    line-height: 1.4;
    color: #0f172a;
  }
  .pw-confirm-ask {
    font-size: 11.5px;
    font-weight: 600;
    color: #1e40af;
    margin-bottom: 2px;
  }

  .pw-hint {
    margin: 0;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.5;
    color: #0f172a;
  }
  .pw-subnote {
    margin-top: 6px;
    font-size: 11.5px;
    line-height: 1.4;
    color: #1e40af;
  }
  .pw-error {
    margin-top: 6px;
    color: #991b1b;
    font-size: 12px;
    line-height: 1.45;
  }

  .pw-input {
    width: 100%;
    box-sizing: border-box;
    margin-top: 8px;
    background: #ffffff;
    border: 1.5px solid #cbd5e1;
    border-radius: 8px;
    color: #0f172a;
    font: 12.5px/1.4 "Segoe UI", system-ui, sans-serif;
    padding: 8px 10px;
    outline: none;
  }
  .pw-input:focus {
    border-color: #1d4ed8;
  }

  .pw-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 10px;
  }
  .pw-btn {
    font: 600 11px/1 "Segoe UI", system-ui, sans-serif;
    padding: 8px 11px;
    border-radius: 7px;
    cursor: pointer;
    border: 1px solid #cbd5e1;
    background: #f1f5f9;
    color: #334155;
    transition: all 140ms ease;
  }
  .pw-btn:hover {
    border-color: #1d4ed8;
    color: #0f172a;
  }
  .pw-btn-sm {
    padding: 6px 8px;
    font-size: 10.5px;
  }
  .pw-btn-primary {
    flex: 1;
    background: #1d4ed8;
    border-color: #1d4ed8;
    color: #f4f7fc;
    font-weight: 700;
  }
  .pw-btn-primary:hover {
    color: white;
    background: #1e40af;
    border-color: #1e40af;
  }

  .pw-btn:focus-visible, .pw-input:focus-visible {
    outline: 2px solid #1d4ed8;
    outline-offset: 2px;
  }

  .pw-scanning {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: #1e40af;
    font-weight: 600;
  }
  .pw-scan-dot {
    width: 8px; height: 8px;
    border-radius: 50%;
    background: #1d4ed8;
    animation: pw-scan-blink 1s ease infinite;
    flex-shrink: 0;
  }
  @keyframes pw-scan-blink {
    0%,100% { opacity: 1; transform: scale(1); }
    50%      { opacity: .35; transform: scale(.65); }
  }

  .pw-pause {
    display: flex;
    gap: 10px;
    align-items: flex-start;
  }
  .pw-pause-icon { font-size: 20px; flex-shrink: 0; }
  .pw-pause-body { font-size: 12.5px; line-height: 1.5; color: #0f172a; }
  .pw-pause-title {
    color: #1e40af;
    font-weight: 700;
    font-size: 11px;
    letter-spacing: .06em;
    text-transform: uppercase;
    margin-bottom: 4px;
  }
  #pw-card:has(.pw-guidance-preview) {
    box-sizing: border-box;
    max-height: calc(100vh - 24px);
    overflow: auto;
  }
  .pw-guidance-preview { overflow-wrap: anywhere; }
  .pw-guidance-preview h2 { margin: 0 0 6px; font-size: 15px; }
  .pw-guidance-preview summary { cursor: pointer; color: #1d4ed8; }
  .pw-guidance-preview .pw-actions, .pw-goal-form { display: flex; flex-wrap: wrap; gap: 6px; }
  .pw-guidance-preview select { max-width: 100%; color: #0f172a; background: white; }
  .pw-guidance-preview :focus-visible { outline: 2px solid #1d4ed8; outline-offset: 2px; }
  .pw-guidance-confidence { color: #334155; background: #e2e8f0; border-radius: 6px; padding: 2px 6px; }
  .pw-guidance-confidence[data-confidence="high"] { color: #065f46; background: #d1fae5; }
  .pw-guidance-confidence[data-confidence="low"] { color: #854d0e; background: #fef3c7; }
</style>

<!-- Ghost cursor SVG (Blue pointer, tip at 5,3) -->
<svg id="pw-cursor" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
  <path d="M5 3L27 14.5L15.8 17.2L10.5 28L5 3Z" fill="rgba(29, 78, 216, 0.2)"/>
  <path d="M5 3L25.5 14L15.3 16.5L10.5 26.5L5 3Z" fill="#ffffff" stroke="#1d4ed8" stroke-width="2" stroke-linejoin="round"/>
  <path d="M8.5 7.5L20.5 14L14.2 15.8L11 22.5L8.5 7.5Z" fill="#1d4ed8" fill-opacity="0.45"/>
</svg>

<!-- Highlight ring around target element -->
<div id="pw-highlight"></div>
<div id="pw-tag"></div>

<!-- Dialogue box attached to the user's cursor -->
<div id="pw-cursor-dialogue"></div>

<!-- Interactive confirmation / context card -->
<div id="pw-card"></div>

<!-- Minimal corner controls while guiding -->
<div id="pw-mini-dock"></div>
`;function ge(n){return`
  <div class="pw-head">
    <span class="pw-brand">\u2B21 POINTWISE</span>
    <span class="pw-pill pw-pill-err">PAUSED</span>
  </div>
  <div class="pw-pause">
    <span class="pw-pause-icon">\u{1F512}</span>
    <div class="pw-pause-body">
      <div class="pw-pause-title">Sensitive Step Detected</div>
      ${k(n)}<br>
      <small style="color:#93a1c2;font-size:11px">PointWise stepped back. Resume when ready.</small>
    </div>
  </div>
  <div class="pw-actions">
    <button class="pw-btn pw-btn-primary" data-pw-action="next">Continue Next \u2192</button>
    <button class="pw-btn" data-pw-action="rescan">Re-scan</button>
  </div>`}function k(n){return n.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}var me={"image/jpeg":[[255,216,255]],"image/png":[[137,80,78,71]],"image/gif":[[71,73,70,56]],"image/webp":[[82,73,70,70]],"application/pdf":[[37,80,68,70]],"application/zip":[[80,75,3,4]]};async function be(n,e,t=!1){let i=[],s={ok:!1,sizeBytes:n.size,errors:i},a=await we(n,8),r=xe(a);if(s.actualMime=r??n.type,r&&!e.allowedMimes.includes(r)&&i.push(`File format not accepted. Detected: ${r}. Allowed: ${e.allowedMimes.join(", ")}.`),e.maxBytes&&n.size>e.maxBytes&&i.push(`File too large: ${Q(n.size)}. Maximum: ${Q(e.maxBytes)}.`),r?.startsWith("image/")&&(e.maxWidth||e.maxHeight)){let u=await ee(n);s.width=u.width,s.height=u.height;let d=e.maxWidth&&u.width>e.maxWidth,f=e.maxHeight&&u.height>e.maxHeight;if(d||f){if(t){let p=e.maxWidth??u.width,b=e.maxHeight??u.height,L=await ve(n,p,b);if(L)return s.resizedBlob=L,s.ok=i.length===0,s}i.push(`Image too large: ${u.width}\xD7${u.height}px. Maximum: ${e.maxWidth??"\u221E"}\xD7${e.maxHeight??"\u221E"}px.`)}}return s.ok=i.length===0,s}function J(n,e){function t(s){s.addEventListener("change",async()=>{let a=s.files?.[0];if(!a)return;let r=n(s);if(!r)return;let u=await be(a,r,!0);e(s,u)})}document.querySelectorAll("input[type=file]").forEach(t);let i=new MutationObserver(s=>{for(let a of s)a.addedNodes.forEach(r=>{r instanceof HTMLInputElement&&r.type==="file"&&t(r),r instanceof HTMLElement&&r.querySelectorAll("input[type=file]").forEach(t)})});return i.observe(document.body,{childList:!0,subtree:!0}),()=>i.disconnect()}async function we(n,e){let i=await n.slice(0,e).arrayBuffer();return new Uint8Array(i)}function xe(n){for(let[e,t]of Object.entries(me))for(let i of t)if(i.every((s,a)=>n[a]===s))return e;return null}async function ee(n){return new Promise((e,t)=>{let i=URL.createObjectURL(n),s=new Image;s.onload=()=>{URL.revokeObjectURL(i),e({width:s.naturalWidth,height:s.naturalHeight})},s.onerror=()=>{URL.revokeObjectURL(i),t(new Error("Could not decode image"))},s.src=i})}async function ve(n,e,t){try{let i=await ee(n),s=Math.min(e/i.width,t/i.height,1),a=Math.round(i.width*s),r=Math.round(i.height*s),u=new OffscreenCanvas(a,r),d=u.getContext("2d"),f=await createImageBitmap(n);return d.drawImage(f,0,0,a,r),f.close(),await u.convertToBlob({type:n.type,quality:.92})}catch{return}}function Q(n){return n<1024?`${n} B`:n<1024**2?`${(n/1024).toFixed(1)} KB`:`${(n/1024**2).toFixed(1)} MB`}var te="__pointwiseContentInitialized";globalThis[te]||(globalThis[te]=!0,ye());function ye(){let n=null,e=null,t=0,i,s="en",a;function r(o){if(!o)return"";try{return new URL(o).href.replace(/#$/,"")}catch{return o.replace(/#$/,"")}}function u(o,c){return!!(o&&c&&(o===c||r(o)===r(c)))}function d(o=i){return o!==void 0&&o===i&&u(location.href,a)}let f=null,p=null,b;chrome.runtime.onMessage.addListener((o,c,l)=>{switch(o.type){case"PING":return l({ok:!0}),!1;case"GUIDANCE_START":return u(location.href,o.pageUrl)?(G(),i=o.requestId,a=o.pageUrl,s=o.language??"en",L(()=>{d(o.requestId)&&H()}),l({ok:!0}),!1):(l({ok:!1}),!1);case"TOGGLE_OFF":case"STOP_GUIDANCE":return G(),l({ok:!0}),!1;case"COLLECT_SNAPSHOT":return d(o.requestId)?(D().then(h=>l({snapshot:d(o.requestId)?h:null})).catch(()=>l({snapshot:null})),!0):(l({snapshot:null}),!1);case"CONTEXT_REQUIRED":return d(o.requestId)?(!n&&document.body&&H(),n?(n.showContextWaiting(o.question,o.popupOpened),l({ok:!0}),!1):(l({ok:!1}),!1)):(l({ok:!1}),!1);case"PLAN_READY":return d(o.requestId)?(!n&&document.body&&H(),n?(e=o.plan,t=0,$(0),l({ok:!0}),!1):(l({ok:!1}),!1)):(l({ok:!1}),!1);case"HIGHLIGHT_STEP":return!d(o.requestId)||!e?(l({ok:!1}),!1):(!n&&document.body&&H(),n?(t=Math.max(0,Math.min(o.stepIndex,Math.max(0,e.steps.length-1))),$(t),l({ok:!0}),!1):(l({ok:!1}),!1));case"PLAN_NEXT_STEP":return!d(o.requestId)||!e?(l({ok:!1}),!1):(R(0),l({ok:!0}),!1);case"PLAN_ERROR":return d(o.requestId)?(!n&&document.body&&H(),n?(n.showNotice(o.message,!0,!1,o.recovery==="rescan"?"Re-scan this page":"Try again"),l({ok:!0}),!1):(l({ok:!1}),!1)):(l({ok:!1}),!1);default:return!1}});function L(o){document.body&&document.readyState!=="loading"?o():document.addEventListener("DOMContentLoaded",o,{once:!0})}function H(){if(!(!d()||!document.body)){if(n||(n=new W,n.onConfirm(()=>{!d()||!e||$(t)}),n.onCancel(()=>{p?.(),p=null}),n.onContextSubmit(o=>{!i||!d()||chrome.runtime.sendMessage({type:"CONTEXT_SUBMITTED",answer:o,requestId:i}).catch(()=>{})}),n.onLost(()=>M({kind:"lost"})),n.onLanguage(o=>M({kind:"language",language:o})),n.onGoal(o=>M({kind:"goal",goal:o})),n.onNext(()=>R()),n.onPlan(()=>{e&&n?.showPlanConfirmation(e,{preserveTarget:!0})}),n.onRescan(()=>I()),n.onDismiss(()=>{p?.(),p=null})),!f){let o=i;f=J(P,(c,l)=>{if(!d(o))return;let h=c.id?`#${CSS.escape(c.id)}`:"input[type=file]";l.ok?n?.pointAt(h,{hint:"\u2705 File validated locally \u2014 safe to submit."}):n?.pointAt(h,{hint:"\u26A0\uFE0F File issue detected before upload",error:l.errors.join(" ")})})}n.showScanning()}}function D(){return new Promise(o=>{L(()=>{let c=F();if(c.elements.length>=3){o(c);return}setTimeout(()=>{o(F())},550)})})}async function M(o){let c=i;if(!c||!d(c))return!1;try{return(await chrome.runtime.sendMessage({type:"GUIDANCE_INTENT",requestId:c,intent:o}))?.ok===!0}catch{return!1}}function I(){!i||!d()||!n||(clearTimeout(b),b=void 0,p?.(),p=null,chrome.runtime.sendMessage({type:"RESCAN",requestId:i}).catch(()=>{}))}function G(){clearTimeout(b),b=void 0,i=void 0,a=void 0,p?.(),p=null,f?.(),f=null,n?.destroy(),n=null,e=null,t=0}function R(o=0){if(!i||!d()||!n||b!==void 0)return;if(!e?.steps[t]){I();return}chrome.runtime.sendMessage({type:"STEP_COMPLETE",requestId:i,stepIndex:t}).catch(()=>{}),p?.(),p=null;let c=++t,l=i,h=()=>{b=void 0,!(!d(l)||t!==c)&&(e?.steps[c]?$(c):I())};o?b=setTimeout(h,o):h()}function $(o){if(!e||!n||!d())return;p?.(),p=null;let c=e.steps[o];if(!c){n.showNotice("\u2705 All visible steps complete! Click Re-scan if the page updated.");return}let l=z(c);if(!l){n.showNotice(c.errorRecovery??"Target element is not visible right now. Try Re-scan.",!0,!0);return}let h=Array.from(document.querySelectorAll("iframe")).map(w=>w.src).filter(Boolean),y=l.parentElement?.textContent??"",E=Z(`${c.hint} ${l.textContent??""}`,y,h);if(E!=="normal"||c.sensitivityClass!=="normal"){let w=E!=="normal"?E:c.sensitivityClass;n.showPauseBanner(B(w));return}if(c.action==="pause"){n.showPauseBanner(c.hint);return}n.pointAtElement(l,{hint:c.hint,action:c.action,stepIndex:o,totalSteps:e.steps.length,...e.confidence?{confidence:e.confidence}:{}}),S(l,c,o)}function S(o,c,l){let h=o.tagName.toLowerCase(),y=o.type?.toLowerCase(),E=h==="input"&&y!=="submit"&&y!=="button"&&y!=="checkbox"&&y!=="radio"||h==="textarea",w=i,v=()=>{!d(w)||t!==l||R(350)};if(E||c.action==="focus"){let x=O=>{O.key==="Enter"&&v()},T=()=>v();o.addEventListener("keydown",x),o.addEventListener("change",T),p=()=>{o.removeEventListener("keydown",x),o.removeEventListener("change",T)}}else{let x=()=>v();o.addEventListener("click",x,{capture:!0,once:!0}),p=()=>{o.removeEventListener("click",x,{capture:!0})}}}function z(o){try{let c=document.querySelectorAll(o.targetSelector);for(let l of c)if(A(l))return l}catch{}if(o.fallbackLabel){let c=o.fallbackLabel.toLowerCase().trim();if(c.length>=2){let l=document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="link"]');for(let h of l){if(h.closest("#pointwise-host")||!A(h))continue;if([h.getAttribute("aria-label"),h.getAttribute("placeholder"),h.getAttribute("title"),h.textContent].filter(Boolean).join(" ").toLowerCase().includes(c))return h}}}return null}function A(o){let c=window.getComputedStyle(o);if(c.display==="none"||c.visibility==="hidden")return!1;let l=o.getBoundingClientRect();return l.width>0&&l.height>0}function B(o){return{captcha:"CAPTCHA detected \u2014 please complete it yourself.",otp:"OTP or verification code required \u2014 please enter it yourself.",payment:"Payment field detected \u2014 please enter your details yourself.",legal:"Legal declaration or agreement \u2014 please read and check it yourself."}[o]??"Sensitive step detected \u2014 PointWise has stepped back."}function P(o){let c=o.accept;if(!c)return null;let l=c.split(",").map(v=>v.trim()).filter(v=>v.includes("/")),y=(o.closest("form, section, div")?.textContent??"").match(/(\d+(?:\.\d+)?)\s*(KB|MB|GB)/i),E;if(y&&y[1]&&y[2]){let v=parseFloat(y[1]),x=y[2].toUpperCase();E=x==="KB"?v*1024:x==="MB"?v*1024**2:v*1024**3}let w={allowedMimes:l};return E!==void 0&&(w.maxBytes=E),w}}})();
