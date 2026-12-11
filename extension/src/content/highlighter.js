(function () {
  const ns = (globalThis.PointWiseContent = globalThis.PointWiseContent || {});

  let activeTargetEl = null;
  let activePayload = null;
  let rafId = null;
  let listenersAttached = false;

  function ensureOverlayRoot() {
    let host = document.getElementById("pointwise-overlay-root");
    if (host) return host;
    host = document.createElement("div");
    host.id = "pointwise-overlay-root";
    host.setAttribute("data-pointwise-ui", "true");
    host.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:visible;margin:0;padding:0;";

    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .pw-ring {
          position: fixed;
          border-radius: 8px;
          pointer-events: none;
          box-sizing: border-box;
          transition: top 0.12s ease, left 0.12s ease, width 0.12s ease, height 0.12s ease;
        }
        .pw-ring.guide {
          border: 3px solid #2563eb;
          background: rgba(37, 99, 235, 0.08);
          box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.22), 0 8px 24px rgba(30, 64, 175, 0.25);
          animation: pwPulse 1.8s infinite;
        }
        .pw-ring.recover {
          border: 3px solid #d97706;
          background: rgba(217, 119, 6, 0.10);
          box-shadow: 0 0 0 4px rgba(245, 158, 11, 0.28), 0 8px 24px rgba(180, 83, 9, 0.25);
          animation: pwPulseAmber 1.4s infinite;
        }
        .pw-card {
          position: fixed;
          max-width: 310px;
          min-width: 210px;
          background: #0f172a;
          color: #f8fafc;
          border-radius: 10px;
          padding: 10px 12px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 13px;
          line-height: 1.4;
          box-shadow: 0 12px 30px rgba(15, 23, 42, 0.35);
          border: 1px solid rgba(148, 163, 184, 0.3);
          pointer-events: none;
        }
        .pw-card.recover {
          background: #451a03;
          border-color: #f59e0b;
        }
        .pw-badge {
          display: inline-block;
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.03em;
          text-transform: uppercase;
          padding: 2px 7px;
          border-radius: 999px;
          margin-bottom: 5px;
          background: #2563eb;
          color: #ffffff;
        }
        .pw-card.recover .pw-badge {
          background: #d97706;
        }
        .pw-text {
          margin: 0;
          color: #f1f5f9;
        }
        @keyframes pwPulse {
          0%, 100% { box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.22), 0 8px 24px rgba(30, 64, 175, 0.25); }
          50% { box-shadow: 0 0 0 8px rgba(37, 99, 235, 0.08), 0 8px 24px rgba(30, 64, 175, 0.25); }
        }
        @keyframes pwPulseAmber {
          0%, 100% { box-shadow: 0 0 0 4px rgba(245, 158, 11, 0.28), 0 8px 24px rgba(180, 83, 9, 0.25); }
          50% { box-shadow: 0 0 0 8px rgba(245, 158, 11, 0.10), 0 8px 24px rgba(180, 83, 9, 0.25); }
        }
      </style>
      <div class="pw-ring" id="pw-ring"></div>
      <div class="pw-card" id="pw-card">
        <div class="pw-badge" id="pw-badge"></div>
        <p class="pw-text" id="pw-text"></p>
      </div>
    `;
    (document.documentElement || document.body).appendChild(host);
    return host;
  }

  function positionOverlay() {
    if (!activeTargetEl || !activeTargetEl.isConnected) {
      clearHighlight();
      return;
    }
    const host = document.getElementById("pointwise-overlay-root");
    if (!host?.shadowRoot) return;

    const ring = host.shadowRoot.getElementById("pw-ring");
    const card = host.shadowRoot.getElementById("pw-card");
    const rect = activeTargetEl.getBoundingClientRect();
    const pad = 5;

    ring.style.top = `${Math.max(0, rect.top - pad)}px`;
    ring.style.left = `${Math.max(0, rect.left - pad)}px`;
    ring.style.width = `${Math.max(16, rect.width + pad * 2)}px`;
    ring.style.height = `${Math.max(16, rect.height + pad * 2)}px`;

    const cardRect = card.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = rect.bottom + 12;
    if (top + cardRect.height > vh - 10) {
      top = Math.max(10, rect.top - cardRect.height - 12);
    }
    let left = Math.min(Math.max(10, rect.left), Math.max(10, vw - cardRect.width - 12));

    card.style.top = `${top}px`;
    card.style.left = `${left}px`;
  }

  function scheduleReposition() {
    if (!activeTargetEl || rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      positionOverlay();
    });
  }

  function attachListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    window.addEventListener("scroll", scheduleReposition, true);
    window.addEventListener("resize", scheduleReposition, true);
  }

  function highlightTarget(payload) {
    if (!payload?.targetId) {
      clearHighlight();
      return false;
    }
    const escaped = globalThis.CSS?.escape ? CSS.escape(payload.targetId) : payload.targetId;
    const target = document.querySelector(`[data-pw-id="${escaped}"]`);
    if (!target) {
      clearHighlight();
      return false;
    }

    activeTargetEl = target;
    activePayload = payload;

    const host = ensureOverlayRoot();
    const ring = host.shadowRoot.getElementById("pw-ring");
    const card = host.shadowRoot.getElementById("pw-card");
    const badge = host.shadowRoot.getElementById("pw-badge");
    const text = host.shadowRoot.getElementById("pw-text");

    const modeClass = payload.isRecovery ? "recover" : "guide";
    ring.className = `pw-ring ${modeClass}`;
    card.className = `pw-card ${modeClass}`;
    badge.textContent = `PointWise • ${payload.stepLabel || (payload.isRecovery ? "Return to Task" : "Next Step")}`;
    text.textContent = payload.instruction || "Follow this highlighted option.";

    try {
      target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    } catch {
      target.scrollIntoView?.();
    }

    attachListeners();
    positionOverlay();
    return true;
  }

  function clearHighlight() {
    activeTargetEl = null;
    activePayload = null;
    const host = document.getElementById("pointwise-overlay-root");
    if (host) host.remove();
  }

  function getActiveTargetInfo() {
    return activePayload;
  }

  ns.highlightTarget = highlightTarget;
  ns.clearHighlight = clearHighlight;
  ns.getActiveTargetInfo = getActiveTargetInfo;
})();
