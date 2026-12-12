import { infer } from "../../gemma-local/engine.js";

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "pw:gemma-webgpu:infer" || sender.id !== chrome.runtime.id || sender.tab) return false;
  // Completion in this prototype remains user-confirmed through the existing UI.
  infer(message.task, message.input).then(
    ({ decision }) => reply({ ok: true, decision }),
    error => reply({ ok: false, error: error.message })
  );
  return true;
});
