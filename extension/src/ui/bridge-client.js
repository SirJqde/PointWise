import { CORE_EVENTS, UI_ACTIONS, UI_PORT_NAME } from "../contracts/messages.js";

export function createUiBridge(runtimeApi = globalThis.chrome?.runtime) {
  let port = null;
  let reqSeq = 0;
  const pending = new Map();
  const listeners = new Set();

  function connect() {
    if (port || !runtimeApi?.connect) return;
    port = runtimeApi.connect({ name: UI_PORT_NAME });
    port.onMessage.addListener((msg) => {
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
    port.onDisconnect.addListener(() => {
      port = null;
      for (const [, entry] of pending) {
        entry.reject(new Error("Connection to background restarted."));
      }
      pending.clear();
    });
  }

  function request(type, payload = {}) {
    connect();
    if (port) {
      const id = `ui_${++reqSeq}`;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        port.postMessage({ id, type, payload });
      });
    }
    if (runtimeApi?.sendMessage) {
      return runtimeApi.sendMessage({ type, payload }).then((res) => {
        if (!res?.ok) throw new Error(res?.error || "Request failed");
        return res.data;
      });
    }
    return Promise.reject(new Error("Extension runtime unavailable."));
  }

  return {
    subscribe(listener) {
      connect();
      listeners.add(listener);
      return () => listeners.delete(listener);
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
