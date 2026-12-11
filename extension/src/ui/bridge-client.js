import { CORE_EVENTS, UI_ACTIONS, UI_PORT_NAME } from "../contracts/messages.js";

export function createUiBridge(runtimeApi = globalThis.chrome?.runtime) {
  let port = null;
  let reqSeq = 0;
  let reconnectTimer = null;
  let reconnectDelay = 250;
  const pending = new Map();
  const listeners = new Set();

  function scheduleReconnect() {
    if (reconnectTimer !== null || !listeners.size || !runtimeApi?.connect) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 5000);
  }

  function dropConnection(disconnectedPort) {
    if (port !== disconnectedPort) return;
    port = null;
    // Posted commands may already have run. Reject them instead of replaying them.
    for (const entry of pending.values()) {
      entry.reject(new Error("Connection to background restarted."));
    }
    pending.clear();
    scheduleReconnect();
  }

  function connect() {
    if (port || !runtimeApi?.connect) return;
    let connectedPort;
    try {
      connectedPort = runtimeApi.connect({ name: UI_PORT_NAME });
    } catch {
      scheduleReconnect();
      return;
    }
    if (!connectedPort) {
      scheduleReconnect();
      return;
    }
    port = connectedPort;
    connectedPort.onMessage.addListener((msg) => {
      if (port !== connectedPort) return;
      reconnectDelay = 250;
      if (msg?.type === CORE_EVENTS.STATE_UPDATED) {
        for (const fn of listeners) fn(msg.payload);
        return;
      }
      if (msg?.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.ok) resolve(msg.data);
        else reject(new Error(msg.error || "Request failed"));
      }
    });
    connectedPort.onDisconnect.addListener(() => dropConnection(connectedPort));
  }

  async function request(type, payload = {}) {
    connect();
    if (port) {
      const requestPort = port;
      const id = `ui_${++reqSeq}`;
      // Only a synchronous send failure is known not to have delivered the command.
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          requestPort.postMessage({ id, type, payload });
        } catch {
          pending.delete(id);
          dropConnection(requestPort);
          try {
            requestPort.disconnect?.();
          } catch {
            // Chrome may already have invalidated this port.
          }
          resolve(sendFallback(type, payload));
        }
      });
    }
    return sendFallback(type, payload);
  }

  async function sendFallback(type, payload) {
    if (runtimeApi?.sendMessage) {
      const res = await runtimeApi.sendMessage({ type, payload });
      if (!res?.ok) throw new Error(res?.error || "Request failed");
      return res.data;
    }
    throw new Error("Extension runtime unavailable.");
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      connect();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
      };
    },
    getState: () => request(UI_ACTIONS.GET_STATE),
    setEnabled: (enabled) => request(UI_ACTIONS.SET_ENABLED, { enabled }),
    setMode: (mode) => request(UI_ACTIONS.SET_MODE, { mode }),
    submitQuery: (query) => request(UI_ACTIONS.SUBMIT_QUERY, { query }),
    answerClarification: (answers) => request(UI_ACTIONS.ANSWER_CLARIFICATION, { answers }),
    selectSite: (siteId) => request(UI_ACTIONS.SELECT_SITE, { siteId }),
    confirmPlan: () => request(UI_ACTIONS.CONFIRM_PLAN),
    cancelPlan: () => request(UI_ACTIONS.CANCEL_PLAN),
    advanceStep: () => request(UI_ACTIONS.ADVANCE_STEP),
    returnToTask: () => request(UI_ACTIONS.RETURN_TO_TASK),
    resetTask: () => request(UI_ACTIONS.RESET_TASK),
    closeExtension: () => request(UI_ACTIONS.CLOSE_EXTENSION),
    updateSettings: (settings) => request(UI_ACTIONS.UPDATE_SETTINGS, settings)
  };
}
