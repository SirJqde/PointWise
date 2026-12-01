var te=Object.defineProperty;var ne=(n,e,i)=>e in n?te(n,e,{enumerable:!0,configurable:!0,writable:!0,value:i}):n[e]=i;var p=(n,e,i)=>ne(n,typeof e!="symbol"?e+"":e,i);const ie=[/password/i,/passcode/i,/pin\b/i,/credit.?card/i,/card.?number/i,/cvv|cvc|csc/i,/expir/i,/otp/i,/one.?time/i,/verification.?code/i,/aadhaar|aadhar/i,/pan.?number/i,/ssn|social.?security/i,/passport.?number/i,/date.?of.?birth|dob\b/i],se=[/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g,/(\+?\d[\s\-]?){9,13}/g,/\b\d{4}\s?\d{4}\s?\d{4}\b/g,/\b[A-Z]{5}\d{4}[A-Z]\b/g,/\b\d{3}-\d{2}-\d{4}\b/g],oe="[REDACTED]";function ae(n,e){const i=`${n} ${e??""}`;return ie.some(t=>t.test(i))}function Y(n){let e=n;for(const i of se)e=e.replace(i,oe);return e.length>120?e.slice(0,120)+"…":e}const re=100;function Z(){const n=[],e=new Set,i=window.innerHeight||800,t=window.innerWidth||1280;document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="link"], [role="textbox"], [role="combobox"], [role="searchbox"], [role="menuitem"], [role="tab"], [tabindex]').forEach(a=>{var P;if(a.closest("#pointwise-host")||!ce(a))return;const s=a.getBoundingClientRect();if(s.width<2||s.height<2)return;const d=le(a),c=a.name??"",f=(P=a.type)==null?void 0:P.toLowerCase();if(ae(d,c)||f==="password"||f==="hidden")return;const m=a.tagName.toLowerCase();if(!d&&m!=="input"&&m!=="select"&&m!=="textarea")return;const k=ue(a);if(!k||e.has(k))return;e.add(k);const M=s.bottom>=0&&s.right>=0&&s.top<=i&&s.left<=t,I=m==="input"||m==="button"||m==="select"||m==="textarea"||a.getAttribute("role")==="button",N=(M?10:0)+(I?5:0),A={selector:k,role:a.getAttribute("role")??m,label:Y(d),tagName:m,rect:{x:Math.round(s.x),y:Math.round(s.y),width:Math.round(s.width),height:Math.round(s.height)},visible:!0,inViewport:M,disabled:a.disabled??!1,_priority:N};m==="input"&&f&&(A.inputType=f),f==="file"&&(A.hasFileInput=!0),n.push(A)}),n.sort((a,s)=>s._priority-a._priority);const o=n.slice(0,re).map(({_priority:a,...s})=>s);return{url:location.href,title:Y(document.title),elements:o}}function ce(n){if(n.getAttribute("aria-hidden")==="true")return!1;const e=window.getComputedStyle(n);return e.display!=="none"&&e.visibility!=="hidden"&&parseFloat(e.opacity||"1")>.05}function le(n){var t,o,a,s;const e=n.id,i=e?(t=document.querySelector(`label[for="${CSS.escape(e)}"]`))==null?void 0:t.textContent:void 0;return n.getAttribute("aria-label")??n.getAttribute("placeholder")??(i==null?void 0:i.trim())??n.getAttribute("title")??((a=(o=n.value)==null?void 0:o.trim)==null?void 0:a.call(o))??((s=n.textContent)==null?void 0:s.replace(/\s+/g," ").trim().slice(0,80))??""}function W(n){try{return document.querySelectorAll(n).length===1}catch{return!1}}function de(n,e){const i=e.replace(/\\/g,"\\\\").replace(/"/g,'\\"');return`[${n}="${i}"]`}function ue(n){if(n.id){const e=`#${CSS.escape(n.id)}`;if(W(e))return e}for(const e of["data-testid","aria-label","name","placeholder"]){const i=n.getAttribute(e);if(i&&i.length<80){const t=`${n.tagName.toLowerCase()}${de(e,i)}`;if(W(t))return t}}return pe(n)}function pe(n){const e=[];let i=n;for(;i&&i.tagName.toLowerCase()!=="html";){if(i.id){const c=`#${CSS.escape(i.id)}`;if(W(c)){e.unshift(c);break}}const t=i.parentElement,o=i.tagName.toLowerCase();if(!t){e.unshift(o);break}const a=i.tagName,s=Array.from(t.children).filter(c=>c.tagName===a),d=s.indexOf(i)+1;e.unshift(s.length>1?`${o}:nth-of-type(${d})`:o),i=t}return e.join(" > ")}const he=[{class:"captcha",patterns:[/captcha/i,/challenge/i,/prove.*human/i],iframeSrcPatterns:[/recaptcha/i,/hcaptcha\.com/i,/turnstile\.cloudflare\.com/i,/altcha\.org/i]},{class:"otp",patterns:[/one.?time/i,/\botp\b/i,/verification.?code/i,/auth.*code/i]},{class:"payment",patterns:[/credit.?card/i,/card.?number/i,/cvv|cvc/i,/upi\b/i,/pay now/i],iframeSrcPatterns:[/stripe\.com/i,/razorpay\.com/i,/braintreegateway\.com/i,/paypal\.com/i,/payu\./i]},{class:"legal",patterns:[/i agree/i,/terms.*condition/i,/declaration/i,/i hereby/i,/consent/i]}];function fe(n,e,i=[]){var o;const t=`${n} ${e}`.toLowerCase();for(const a of he){const s=a.patterns.some(c=>c.test(t)),d=((o=a.iframeSrcPatterns)==null?void 0:o.some(c=>i.some(f=>c.test(f))))??!1;if(s||d)return a.class}return"normal"}const ge={en:["Step preview","High","Medium","Low","Why this step?","I’m Lost","Language","Voice input","Use goal","Paused","Target unavailable","Listening…","Voice unavailable. Type your goal instead.","Goal","Confidence","Requesting guidance…","Could not update guidance. Try again."],hi:["चरण का पूर्वावलोकन","उच्च","मध्यम","कम","यह चरण क्यों?","मुझे मदद चाहिए","भाषा","बोलकर लिखें","लक्ष्य इस्तेमाल करें","रुका हुआ","लक्ष्य तत्व उपलब्ध नहीं है","सुन रहा है…","आवाज़ उपलब्ध नहीं है। अपना लक्ष्य लिखें।","लक्ष्य","विश्वास स्तर","मार्गदर्शन माँगा जा रहा है…","मार्गदर्शन अपडेट नहीं हुआ। फिर कोशिश करें।"],kn:["ಹಂತದ ಮುನ್ನೋಟ","ಹೆಚ್ಚು","ಮಧ್ಯಮ","ಕಡಿಮೆ","ಈ ಹಂತ ಏಕೆ?","ನನಗೆ ಸಹಾಯ ಬೇಕು","ಭಾಷೆ","ಧ್ವನಿ ಇನ್‌ಪುಟ್","ಗುರಿ ಬಳಸಿ","ವಿರಾಮ","ಗುರಿ ಅಂಶ ಲಭ್ಯವಿಲ್ಲ","ಆಲಿಸುತ್ತಿದೆ…","ಧ್ವನಿ ಲಭ್ಯವಿಲ್ಲ. ನಿಮ್ಮ ಗುರಿಯನ್ನು ಟೈಪ್ ಮಾಡಿ.","ಗುರಿ","ವಿಶ್ವಾಸ ಮಟ್ಟ","ಮಾರ್ಗದರ್ಶನ ಕೇಳಲಾಗುತ್ತಿದೆ…","ಮಾರ್ಗದರ್ಶನ ನವೀಕರಿಸಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."],ta:["படி முன்னோட்டம்","அதிகம்","நடுத்தரம்","குறைவு","இந்தப் படி ஏன்?","எனக்கு உதவி தேவை","மொழி","குரல் உள்ளீடு","இலக்கைப் பயன்படுத்தவும்","இடைநிறுத்தம்","இலக்கு கிடைக்கவில்லை","கேட்கிறது…","குரல் வசதி கிடைக்கவில்லை. இலக்கைத் தட்டச்சு செய்யவும்.","இலக்கு","நம்பிக்கை நிலை","வழிகாட்டல் கோரப்படுகிறது…","வழிகாட்டலைப் புதுப்பிக்க முடியவில்லை. மீண்டும் முயலவும்."]};function me(n,e,i){var F;const[t,o,a,s,d,c,f,m,k,M,I,N,A,P,z,q,B]=ge[e.language],C=document.createElement("section");C.className="pw-guidance-preview",C.lang=e.language;for(const b of["click","keydown","submit","change"])C.addEventListener(b,x=>x.stopPropagation());const O=document.createElement("h2");O.textContent=t;const $=document.createElement("span");$.className="pw-guidance-confidence",e.confidence&&($.dataset.confidence=e.confidence,$.textContent=z+" · "+{high:o,medium:a,low:s}[e.confidence]);const r=document.createElement("p"),l=n.steps[0],u=!!(e.pauseReason||(l==null?void 0:l.action)==="pause"||l&&l.sensitivityClass!=="normal");if(r.textContent=u?[M,e.pauseReason||(l==null?void 0:l.hint)].filter(Boolean).join(" · "):(l==null?void 0:l.hint)??n.error??n.clarifyingQuestion??n.taskGoal,C.append(O),e.confidence&&C.append($),C.append(r),!((F=e.target)!=null&&F.isConnected)&&!u&&l){const b=document.createElement("p");b.textContent=I,C.append(b)}if(e.reason){const b=document.createElement("details"),x=document.createElement("summary");x.textContent=d;const L=document.createElement("p");L.textContent=e.reason,b.append(x,L),C.append(b)}const h=document.createElement("div");h.className="pw-actions";const g=document.createElement("button");g.type="button",g.className="pw-btn pw-btn-primary",g.textContent=c,g.addEventListener("click",()=>void U(i.onLost));const y=document.createElement("select");y.setAttribute("aria-label",f);const H={en:"English",hi:"हिन्दी",kn:"ಕನ್ನಡ",ta:"தமிழ்"};for(const[b,x]of Object.entries(H)){const L=document.createElement("option");L.value=b,L.textContent=x,y.append(L)}y.value=e.language,y.addEventListener("change",()=>{const b=y.value;y.value=e.language,b!==e.language&&U(()=>i.onLanguage(b))}),h.append(g,y);const v=document.createElement("form");v.className="pw-goal-form";const w=document.createElement("input");w.className="pw-input",w.required=!0,w.setAttribute("aria-label",P),w.placeholder=P;const E=document.createElement("button");E.className="pw-btn",E.textContent=k,v.addEventListener("submit",b=>{b.preventDefault();const x=w.value.trim();x&&U(()=>i.onGoal(x))});const S=document.createElement("button");S.type="button",S.className="pw-btn",S.textContent=m;const T=document.createElement("p");T.setAttribute("role","status");let _=!1,G=!1;async function U(b){if(_||G)return;_=!0;const x=[g,y,E];x.forEach(L=>{L.disabled=!0}),T.textContent=q;try{if(await b())return}catch{}G||(T.textContent=B,x.forEach(L=>{L.disabled=!1}),_=!1)}const X=window;let R;return S.addEventListener("click",()=>{const b=X.SpeechRecognition??X.webkitSpeechRecognition;if(!b){T.textContent=A;return}const x=new b;R=x,x.lang={en:"en-IN",hi:"hi-IN",kn:"kn-IN",ta:"ta-IN"}[e.language],x.onresult=L=>{var V,j;w.value=((j=(V=L.results[0])==null?void 0:V[0])==null?void 0:j.transcript)??"",T.textContent="",w.focus()},x.onerror=()=>{T.textContent=A},x.onend=()=>{S.disabled=!1,T.textContent===N&&(T.textContent="")},T.textContent=N,S.disabled=!0;try{x.start()}catch{S.disabled=!1,T.textContent=A}}),v.append(w,S,E),C.append(h,v,T),{panel:C,dispose(){G=!0,R&&(R.onresult=R.onerror=R.onend=null,R.abort())}}}class we{constructor(){p(this,"shadow");p(this,"cursor");p(this,"cursorDialogue");p(this,"card");p(this,"miniDock");p(this,"highlight");p(this,"tag");p(this,"state","idle");p(this,"currentTarget",null);p(this,"hasPlacedCursor",!1);p(this,"resizeObserver");p(this,"scrollRafId",null);p(this,"userMouseX");p(this,"userMouseY");p(this,"confirmHandlers",[]);p(this,"cancelHandlers",[]);p(this,"nextHandlers",[]);p(this,"rescanHandlers",[]);p(this,"dismissHandlers",[]);p(this,"contextHandlers",[]);p(this,"lostHandlers",[]);p(this,"languageHandlers",[]);p(this,"goalHandlers",[]);p(this,"disposePreview");p(this,"boundSyncPosition");p(this,"boundMouseTrack");var i;(i=document.getElementById("pointwise-host"))==null||i.remove(),this.userMouseX=Math.round((window.innerWidth||1e3)*.5),this.userMouseY=Math.round((window.innerHeight||700)*.35);const e=document.createElement("div");e.setAttribute("id","pointwise-host"),e.style.cssText="all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;",document.body.appendChild(e),this.shadow=e.attachShadow({mode:"closed"}),this.shadow.innerHTML=be,this.cursor=this.shadow.querySelector("#pw-cursor"),this.cursorDialogue=this.shadow.querySelector("#pw-cursor-dialogue"),this.card=this.shadow.querySelector("#pw-card"),this.miniDock=this.shadow.querySelector("#pw-mini-dock"),this.highlight=this.shadow.querySelector("#pw-highlight"),this.tag=this.shadow.querySelector("#pw-tag"),this.boundSyncPosition=()=>this.syncPosition(),this.boundMouseTrack=t=>this.handleMouseTrack(t),window.addEventListener("scroll",this.boundSyncPosition,{capture:!0,passive:!0}),window.addEventListener("resize",this.boundSyncPosition,{passive:!0}),document.addEventListener("mousemove",this.boundMouseTrack,{capture:!0,passive:!0}),document.addEventListener("mousedown",this.boundMouseTrack,{capture:!0,passive:!0}),this.resizeObserver=new ResizeObserver(()=>this.syncPosition()),this.card.addEventListener("click",t=>{const o=t.target.closest("[data-pw-action]");if(!o)return;t.stopPropagation();const a=o.dataset.pwAction;if(a==="confirm")this.userMouseX=t.clientX,this.userMouseY=t.clientY,this.card.style.display="none",this.confirmHandlers.forEach(s=>s());else if(a==="cancel")this.withdraw(),this.cancelHandlers.forEach(s=>s());else if(a==="rescan")this.rescanHandlers.forEach(s=>s());else if(a==="dismiss")this.withdraw(),this.dismissHandlers.forEach(s=>s());else if(a==="next")this.card.style.display="none",this.nextHandlers.forEach(s=>s());else if(a==="submit-context"){const s=this.card.querySelector("#pw-inline-context"),d=(s==null?void 0:s.value.trim())??"";this.contextHandlers.forEach(c=>c(d))}}),this.card.addEventListener("keydown",t=>{if(t.key==="Enter"){const o=t.target.closest("#pw-inline-context");o&&(t.preventDefault(),this.contextHandlers.forEach(a=>a(o.value.trim())))}}),this.miniDock.addEventListener("click",t=>{const o=t.target.closest("[data-pw-action]");if(!o)return;t.stopPropagation();const a=o.dataset.pwAction;a==="next"&&this.nextHandlers.forEach(s=>s()),a==="rescan"&&this.rescanHandlers.forEach(s=>s()),a==="dismiss"&&(this.withdraw(),this.dismissHandlers.forEach(s=>s()))})}onConfirm(e){this.confirmHandlers.push(e)}onCancel(e){this.cancelHandlers.push(e)}onNext(e){this.nextHandlers.push(e)}onRescan(e){this.rescanHandlers.push(e)}onDismiss(e){this.dismissHandlers.push(e)}onContextSubmit(e){this.contextHandlers.push(e)}onLost(e){this.lostHandlers.push(e)}onLanguage(e){this.languageHandlers.push(e)}onGoal(e){this.goalHandlers.push(e)}show(e,i){this.withdraw();const t=e.steps[0],o=i.target;o!=null&&o.isConnected&&(t==null?void 0:t.sensitivityClass)==="normal"&&t.action!=="pause"&&i.confidence!=="low"&&!i.pauseReason&&(this.pointAtElement(o,{hint:t.hint,action:t.action,...i.stepIndex!==void 0?{stepIndex:i.stepIndex}:{},...i.totalSteps!==void 0?{totalSteps:i.totalSteps}:{}}),this.cursorDialogue.style.display="none");const a=me(e,i,{onLost:()=>{var s,d;return((d=(s=this.lostHandlers)[0])==null?void 0:d.call(s))??Promise.resolve(!1)},onLanguage:s=>{var d,c;return((c=(d=this.languageHandlers)[0])==null?void 0:c.call(d,s))??Promise.resolve(!1)},onGoal:s=>{var d,c;return((c=(d=this.goalHandlers)[0])==null?void 0:c.call(d,s))??Promise.resolve(!1)}});this.disposePreview=a.dispose,this.card.replaceChildren(a.panel),this.card.style.display="block",this.positionCardAtCursor()}showScanning(){this.clearTargetVisuals(),this.card.style.display="none",this.miniDock.style.display="none",this.state="scanning",this.cursorDialogue.innerHTML=`
      <div class="pw-cd-head">
        <span class="pw-brand">⬡ POINTWISE</span>
        <span class="pw-pill">ANALYSING</span>
      </div>
      <div class="pw-scanning">
        <span class="pw-scan-dot"></span>
        Preparing AI plan…
      </div>
    `,this.cursorDialogue.style.display="block",this.positionCursorDialogue(this.userMouseX,this.userMouseY)}showContextWaiting(e,i){this.clearTargetVisuals(),this.cursorDialogue.style.display="none",this.miniDock.style.display="none",this.state="context",i?this.card.innerHTML=`
        <div class="pw-head">
          <span class="pw-brand">⬡ POINTWISE</span>
          <span class="pw-pill">CONTEXT NEEDED</span>
        </div>
        <div class="pw-hint">Please answer the follow-up question in the PointWise popup:</div>
        <div class="pw-subnote">${D(e)}</div>
      `:this.card.innerHTML=`
        <div class="pw-head">
          <span class="pw-brand">⬡ POINTWISE</span>
          <span class="pw-pill">MORE DETAILS</span>
        </div>
        <div class="pw-hint">${D(e)}</div>
        <input id="pw-inline-context" class="pw-input" type="text" placeholder="Type details and press Enter…" />
        <div class="pw-actions">
          <button class="pw-btn pw-btn-primary" data-pw-action="submit-context">Continue ▶</button>
          <button class="pw-btn" data-pw-action="cancel">Cancel</button>
        </div>
      `,this.card.style.display="block",this.positionCardAtCursor(),i||setTimeout(()=>{var t;(t=this.card.querySelector("#pw-inline-context"))==null||t.focus()},30)}showPlanConfirmation(e){this.clearTargetVisuals(),this.cursorDialogue.style.display="none",this.miniDock.style.display="none",this.state="confirm";const i=e.steps.map((t,o)=>`
        <li class="pw-plan-item">
          <span class="pw-plan-num">${o+1}</span>
          <span class="pw-plan-text">${D(t.hint)}</span>
        </li>`).join("");this.card.innerHTML=`
      <div class="pw-head">
        <span class="pw-brand">⬡ POINTWISE</span>
        <span class="pw-pill">PLAN OF ACTION</span>
      </div>
      <div class="pw-plan-goal">${D(e.taskGoal||"Task Guidance")}</div>
      <ol class="pw-plan-list">${i}</ol>
      <div class="pw-confirm-ask">Confirm to highlight Step 1 and begin?</div>
      <div class="pw-actions">
        <button class="pw-btn pw-btn-primary" data-pw-action="confirm">Confirm &amp; Continue ▶</button>
        <button class="pw-btn" data-pw-action="cancel">Cancel</button>
      </div>
    `,this.card.style.display="block",this.positionCardAtCursor()}async pointAtElement(e,i){this.currentTarget&&this.resizeObserver.unobserve(this.currentTarget),this.currentTarget=e,this.resizeObserver.observe(e),this.card.style.display="none";const t=e.getBoundingClientRect(),o=t.top<40||t.bottom>window.innerHeight-40||t.left<0||t.right>window.innerWidth;o&&e.scrollIntoView({behavior:"smooth",block:"center",inline:"nearest"}),this.state="active",this.renderCursorDialogue(i),this.renderMiniDock(i),this.renderTargetVisuals(e,i),o&&this.startSmoothScrollTracking()}async pointAt(e,i){let t=null;try{t=document.querySelector(e)}catch{t=null}if(!t){this.showNotice(i.error??"Could not locate the expected element.",!0);return}await this.pointAtElement(t,i)}showNotice(e,i=!1,t=!1,o="Re-scan"){this.clearTargetVisuals(),this.cursorDialogue.style.display="none",this.miniDock.style.display="none",this.state="idle",this.card.innerHTML=`
      <div class="pw-head">
        <span class="pw-brand">⬡ POINTWISE</span>
        <span class="pw-pill ${i?"pw-pill-err":""}">${i?"NOTICE":"DONE"}</span>
      </div>
      <div class="${i?"pw-error":"pw-hint"}">${D(e)}</div>
      <div class="pw-actions">
        <button class="pw-btn pw-btn-primary" data-pw-action="rescan">${D(o)} ↻</button>
        ${t?'<button class="pw-btn" data-pw-action="next">Skip step</button>':""}
        <button class="pw-btn" data-pw-action="dismiss">Hide</button>
      </div>
    `,this.card.style.display="block",this.positionCardAtCursor()}showPauseBanner(e){this.clearTargetVisuals(),this.cursorDialogue.style.display="none",this.miniDock.style.display="none",this.state="paused",this.card.innerHTML=xe(e),this.card.style.display="block",this.positionCardAtCursor()}withdraw(){this.clearTargetVisuals(),this.cursorDialogue.style.display="none",this.card.style.display="none",this.miniDock.style.display="none",this.state="withdrawn"}destroy(){var e;(e=this.disposePreview)==null||e.call(this),this.scrollRafId!==null&&cancelAnimationFrame(this.scrollRafId),this.resizeObserver.disconnect(),window.removeEventListener("scroll",this.boundSyncPosition,{capture:!0}),window.removeEventListener("resize",this.boundSyncPosition),document.removeEventListener("mousemove",this.boundMouseTrack,{capture:!0}),document.removeEventListener("mousedown",this.boundMouseTrack,{capture:!0}),this.shadow.host.remove()}clearTargetVisuals(){var e;(e=this.disposePreview)==null||e.call(this),this.disposePreview=void 0,this.currentTarget&&(this.resizeObserver.unobserve(this.currentTarget),this.currentTarget=null),this.cursor.style.display="none",this.highlight.style.display="none",this.tag.style.display="none"}renderTargetVisuals(e,i){const t=e.getBoundingClientRect();if(t.width<=0||t.height<=0)return;const o=5,a=Math.max(2,t.left-o),s=Math.max(2,t.top-o),d=t.width+o*2,c=t.height+o*2;if(this.highlight.style.left=`${a}px`,this.highlight.style.top=`${s}px`,this.highlight.style.width=`${d}px`,this.highlight.style.height=`${c}px`,this.highlight.style.display="block",i){const M=(i.stepIndex??0)+1,I=K(i.action);this.tag.textContent=`STEP ${M} • ${I}`}const f=s>28?s-24:s+c+6;this.tag.style.left=`${Math.min(a,Math.max(8,window.innerWidth-160))}px`,this.tag.style.top=`${f}px`,this.tag.style.display="block";const m=t.left+Math.min(t.width*.72,Math.max(t.width-14,t.width*.5)),k=t.top+Math.min(t.height*.68,Math.max(t.height-8,t.height*.5));this.moveGhostCursorTo(m,k)}moveGhostCursorTo(e,i){const t=Math.round(e-5),o=Math.round(i-3);if(!this.hasPlacedCursor){const a=Math.max(24,this.userMouseX),s=Math.max(24,this.userMouseY);this.cursor.style.display="block",this.cursor.style.transform=`translate(${a}px, ${s}px)`,this.cursor.style.opacity="0",this.cursor.getBoundingClientRect(),this.hasPlacedCursor=!0}this.cursor.style.display="block",this.cursor.style.opacity="1",this.cursor.style.transform=`translate(${t}px, ${o}px)`}renderCursorDialogue(e){const i=(e.stepIndex??0)+1,t=e.totalSteps??1,o=K(e.action);this.cursorDialogue.innerHTML=`
      <div class="pw-cd-head">
        <span class="pw-brand">⬡ POINTWISE</span>
        <span class="pw-pill">STEP ${i}/${t} · ${o}</span>
      </div>
      <div class="pw-cd-hint">${D(e.hint)}</div>
      <div class="pw-cd-sub">Act on the highlighted element to continue</div>
    `,this.cursorDialogue.style.display="block",this.positionCursorDialogue(this.userMouseX,this.userMouseY)}renderMiniDock(e){const i=(e.stepIndex??0)+1,t=e.totalSteps??1,o=i>=t;this.miniDock.innerHTML=`
      <span class="pw-dock-label">Step ${i}/${t}</span>
      <button class="pw-btn pw-btn-primary pw-btn-sm" data-pw-action="next">${o?"Done ↻":"Next →"}</button>
      <button class="pw-btn pw-btn-sm" data-pw-action="rescan">Re-scan</button>
      <button class="pw-btn pw-btn-sm" data-pw-action="dismiss">Hide</button>
    `,this.miniDock.style.display="flex"}positionCursorDialogue(e,i){const t=this.cursorDialogue.offsetWidth||268,o=this.cursorDialogue.offsetHeight||86,a=window.innerWidth||1280,s=window.innerHeight||800;let d=e+18,c=i+20;d+t+12>a&&(d=Math.max(8,e-t-14)),c+o+12>s&&(c=Math.max(8,i-o-14)),this.cursorDialogue.style.transform=`translate3d(${Math.round(d)}px, ${Math.round(c)}px, 0)`}positionCardAtCursor(){const e=this.card.offsetWidth||336,i=this.card.offsetHeight||220,t=window.innerWidth||1280,o=window.innerHeight||800;let a=this.userMouseX+16,s=this.userMouseY+16;a+e+16>t&&(a=Math.max(12,t-e-18)),s+i+16>o&&(s=Math.max(12,o-i-18)),this.card.style.left=`${Math.round(a)}px`,this.card.style.top=`${Math.round(s)}px`}handleMouseTrack(e){this.userMouseX=e.clientX,this.userMouseY=e.clientY,(this.state==="scanning"||this.state==="active")&&this.positionCursorDialogue(e.clientX,e.clientY)}syncPosition(){if(!(this.state!=="active"||!this.currentTarget)){if(!this.currentTarget.isConnected){this.clearTargetVisuals();return}this.renderTargetVisuals(this.currentTarget)}}startSmoothScrollTracking(){this.scrollRafId!==null&&cancelAnimationFrame(this.scrollRafId);const e=performance.now(),i=()=>{this.syncPosition(),performance.now()-e<650&&this.state==="active"?this.scrollRafId=requestAnimationFrame(i):this.scrollRafId=null};this.scrollRafId=requestAnimationFrame(i)}}function K(n){return n==="focus"?"ENTER":n==="file-upload"?"UPLOAD":n==="scroll"?"SCROLL":"CLICK"}const be=`
<style>
  :host { all: initial; }

  /* ── Ghost Cursor ─────────────────────────────────────────── */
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

  /* ── Element Highlight Ring ───────────────────────────────── */
  #pw-highlight {
    position: fixed;
    pointer-events: none;
    z-index: 2147483644;
    border-radius: 8px;
    display: none;
    border: 2px solid #1d4ed8;
    background: rgba(29, 78, 216, 0.08);
    box-shadow: 0 0 0 2px white, 0 0 0 4px rgba(29, 78, 216, .2);
  }

  /* ── Floating Step Tag over Target Element ────────────────── */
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

  /* ── Cursor-Attached Action Dialogue Box ──────────────────── */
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

  /* ── Anchored Plan / Context Card (interactive) ───────────── */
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

  /* ── Corner Mini Dock (Next / Re-scan / Hide) ─────────────── */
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

  /* ── Shared typography & buttons ──────────────────────────── */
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
`;function xe(n){return`
  <div class="pw-head">
    <span class="pw-brand">⬡ POINTWISE</span>
    <span class="pw-pill pw-pill-err">PAUSED</span>
  </div>
  <div class="pw-pause">
    <span class="pw-pause-icon">🔒</span>
    <div class="pw-pause-body">
      <div class="pw-pause-title">Sensitive Step Detected</div>
      ${D(n)}<br>
      <small style="color:#93a1c2;font-size:11px">PointWise stepped back. Resume when ready.</small>
    </div>
  </div>
  <div class="pw-actions">
    <button class="pw-btn pw-btn-primary" data-pw-action="next">Continue Next →</button>
    <button class="pw-btn" data-pw-action="rescan">Re-scan</button>
  </div>`}function D(n){return n.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}const ye={"image/jpeg":[[255,216,255]],"image/png":[[137,80,78,71]],"image/gif":[[71,73,70,56]],"image/webp":[[82,73,70,70]],"application/pdf":[[37,80,68,70]],"application/zip":[[80,75,3,4]]};async function ve(n,e,i=!1){const t=[],o={ok:!1,sizeBytes:n.size,errors:t},a=await Ee(n,8),s=Te(a);if(o.actualMime=s??n.type,s&&!e.allowedMimes.includes(s)&&t.push(`File format not accepted. Detected: ${s}. Allowed: ${e.allowedMimes.join(", ")}.`),e.maxBytes&&n.size>e.maxBytes&&t.push(`File too large: ${Q(n.size)}. Maximum: ${Q(e.maxBytes)}.`),s!=null&&s.startsWith("image/")&&(e.maxWidth||e.maxHeight)){const d=await ee(n);o.width=d.width,o.height=d.height;const c=e.maxWidth&&d.width>e.maxWidth,f=e.maxHeight&&d.height>e.maxHeight;if(c||f){if(i){const m=e.maxWidth??d.width,k=e.maxHeight??d.height,M=await ke(n,m,k);if(M)return o.resizedBlob=M,o.ok=t.length===0,o}t.push(`Image too large: ${d.width}×${d.height}px. Maximum: ${e.maxWidth??"∞"}×${e.maxHeight??"∞"}px.`)}}return o.ok=t.length===0,o}function Ce(n,e){function i(o){o.addEventListener("change",async()=>{var c;const a=(c=o.files)==null?void 0:c[0];if(!a)return;const s=n(o);if(!s)return;const d=await ve(a,s,!0);e(o,d)})}document.querySelectorAll("input[type=file]").forEach(i);const t=new MutationObserver(o=>{for(const a of o)a.addedNodes.forEach(s=>{s instanceof HTMLInputElement&&s.type==="file"&&i(s),s instanceof HTMLElement&&s.querySelectorAll("input[type=file]").forEach(i)})});return t.observe(document.body,{childList:!0,subtree:!0}),()=>t.disconnect()}async function Ee(n,e){const t=await n.slice(0,e).arrayBuffer();return new Uint8Array(t)}function Te(n){for(const[e,i]of Object.entries(ye))for(const t of i)if(t.every((o,a)=>n[a]===o))return e;return null}async function ee(n){return new Promise((e,i)=>{const t=URL.createObjectURL(n),o=new Image;o.onload=()=>{URL.revokeObjectURL(t),e({width:o.naturalWidth,height:o.naturalHeight})},o.onerror=()=>{URL.revokeObjectURL(t),i(new Error("Could not decode image"))},o.src=t})}async function ke(n,e,i){try{const t=await ee(n),o=Math.min(e/t.width,i/t.height,1),a=Math.round(t.width*o),s=Math.round(t.height*o),d=new OffscreenCanvas(a,s),c=d.getContext("2d"),f=await createImageBitmap(n);return c.drawImage(f,0,0,a,s),f.close(),await d.convertToBlob({type:n.type,quality:.92})}catch{return}}function Q(n){return n<1024?`${n} B`:n<1024**2?`${(n/1024).toFixed(1)} KB`:`${(n/1024**2).toFixed(1)} MB`}const J="__pointwiseContentInitialized";globalThis[J]||(globalThis[J]=!0,Le());function Le(){let n=null,e=null,i=0,t,o="en",a;function s(r=t){return r!==void 0&&r===t&&location.href===a}let d=null,c=null,f;chrome.runtime.onMessage.addListener((r,l,u)=>{switch(r.type){case"PING":return u({ok:!0}),!1;case"GUIDANCE_START":return location.href!==r.pageUrl||(A(),t=r.requestId,a=r.pageUrl,o=r.language??"en",m(()=>{s(r.requestId)&&k()}),u({ok:!0})),!1;case"TOGGLE_OFF":return A(),u({ok:!0}),!1;case"COLLECT_SNAPSHOT":return s(r.requestId)?(M().then(h=>u({snapshot:s(r.requestId)?h:null})).catch(()=>u({snapshot:null})),!0):(u({snapshot:null}),!1);case"CONTEXT_REQUIRED":return!s(r.requestId)||!n||(n.showContextWaiting(r.question,r.popupOpened),u({ok:!0})),!1;case"PLAN_READY":return!s(r.requestId)||!n||(e=r.plan,i=0,n.showPlanConfirmation(r.plan),u({ok:!0})),!1;case"PLAN_ERROR":return!s(r.requestId)||!n||(n.showNotice(r.message,!0,!1,r.recovery==="rescan"?"Re-scan this page":"Try again"),u({ok:!0})),!1;default:return!1}});function m(r){document.body&&document.readyState!=="loading"?r():document.addEventListener("DOMContentLoaded",r,{once:!0})}function k(){if(!(!s()||!document.body)){if(n||(n=new we,n.onConfirm(()=>{!s()||!e||(i=0,z(0))}),n.onCancel(()=>{c==null||c(),c=null}),n.onContextSubmit(r=>{!t||!s()||chrome.runtime.sendMessage({type:"CONTEXT_SUBMITTED",answer:r,requestId:t}).catch(()=>{})}),n.onLost(()=>I({kind:"lost"})),n.onLanguage(r=>I({kind:"language",language:r})),n.onGoal(r=>I({kind:"goal",goal:r})),n.onNext(()=>P()),n.onRescan(()=>N()),n.onDismiss(()=>{c==null||c(),c=null})),!d){const r=t;d=Ce($,(l,u)=>{if(!s(r))return;const h=l.id?`#${CSS.escape(l.id)}`:"input[type=file]";u.ok?n==null||n.pointAt(h,{hint:"✅ File validated locally — safe to submit."}):n==null||n.pointAt(h,{hint:"⚠️ File issue detected before upload",error:u.errors.join(" ")})})}n.showScanning()}}function M(){return new Promise(r=>{m(()=>{const l=Z();if(l.elements.length>=3){r(l);return}setTimeout(()=>{r(Z())},550)})})}async function I(r){const l=t;if(!l||!s(l))return!1;try{const u=await chrome.runtime.sendMessage({type:"GUIDANCE_INTENT",requestId:l,intent:r});return(u==null?void 0:u.ok)===!0}catch{return!1}}function N(){!t||!s()||!n||(clearTimeout(f),f=void 0,c==null||c(),c=null,chrome.runtime.sendMessage({type:"RESCAN",requestId:t}).catch(()=>{}))}function A(){clearTimeout(f),f=void 0,t=void 0,a=void 0,c==null||c(),c=null,d==null||d(),d=null,n==null||n.destroy(),n=null,e=null,i=0}function P(r=0){if(!t||!s()||!n||f!==void 0)return;if(!(e!=null&&e.steps[i])){N();return}chrome.runtime.sendMessage({type:"STEP_COMPLETE",requestId:t,stepIndex:i}).catch(()=>{}),c==null||c(),c=null;const l=++i,u=t,h=()=>{f=void 0,!(!s(u)||i!==l)&&(e!=null&&e.steps[l]?z(l):N())};r?f=setTimeout(h,r):h()}function z(r){var H;if(!e||!n||!s())return;c==null||c(),c=null;const l=e.steps[r];if(!l){n.showNotice("✅ All visible steps complete! Click Re-scan if the page updated.");return}const u=B(l);if(!u){n.showNotice(l.errorRecovery??"Target element is not visible right now. Try Re-scan.",!0,!0);return}const h=Array.from(document.querySelectorAll("iframe")).map(v=>v.src).filter(Boolean),g=((H=u.parentElement)==null?void 0:H.textContent)??"",y=fe(`${l.hint} ${u.textContent??""}`,g,h);if(y!=="normal"||l.sensitivityClass!=="normal"){const v=y!=="normal"?y:l.sensitivityClass;n.showPauseBanner(O(v));return}if(l.action==="pause"){n.showPauseBanner(l.hint);return}n.show({...e,steps:[l]},{target:u,language:o,stepIndex:r,totalSteps:e.steps.length,...e.confidence?{confidence:e.confidence}:{},...e.reason&&r===0?{reason:e.reason}:{}}),e.confidence!=="low"&&q(u,l,r)}function q(r,l,u){var w;const h=r.tagName.toLowerCase(),g=(w=r.type)==null?void 0:w.toLowerCase(),y=h==="input"&&g!=="submit"&&g!=="button"&&g!=="checkbox"&&g!=="radio"||h==="textarea",H=t,v=()=>{!s(H)||i!==u||P(350)};if(y||l.action==="focus"){const E=T=>{T.key==="Enter"&&v()},S=()=>v();r.addEventListener("keydown",E),r.addEventListener("change",S),c=()=>{r.removeEventListener("keydown",E),r.removeEventListener("change",S)}}else{const E=()=>v();r.addEventListener("click",E,{capture:!0,once:!0}),c=()=>{r.removeEventListener("click",E,{capture:!0})}}}function B(r){try{const l=document.querySelectorAll(r.targetSelector);for(const u of l)if(C(u))return u}catch{}if(r.fallbackLabel){const l=r.fallbackLabel.toLowerCase().trim();if(l.length>=2){const u=document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="link"]');for(const h of u){if(h.closest("#pointwise-host")||!C(h))continue;if([h.getAttribute("aria-label"),h.getAttribute("placeholder"),h.getAttribute("title"),h.textContent].filter(Boolean).join(" ").toLowerCase().includes(l))return h}}}return null}function C(r){const l=window.getComputedStyle(r);if(l.display==="none"||l.visibility==="hidden")return!1;const u=r.getBoundingClientRect();return u.width>0&&u.height>0}function O(r){return{captcha:"CAPTCHA detected — please complete it yourself.",otp:"OTP or verification code required — please enter it yourself.",payment:"Payment field detected — please enter your details yourself.",legal:"Legal declaration or agreement — please read and check it yourself."}[r]??"Sensitive step detected — PointWise has stepped back."}function $(r){var v;const l=r.accept;if(!l)return null;const u=l.split(",").map(w=>w.trim()).filter(w=>w.includes("/")),g=(((v=r.closest("form, section, div"))==null?void 0:v.textContent)??"").match(/(\d+(?:\.\d+)?)\s*(KB|MB|GB)/i);let y;if(g&&g[1]&&g[2]){const w=parseFloat(g[1]),E=g[2].toUpperCase();y=E==="KB"?w*1024:E==="MB"?w*1024**2:w*1024**3}const H={allowedMimes:u};return y!==void 0&&(H.maxBytes=y),H}}
