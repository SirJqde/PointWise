const HOST_PATH = "src/offscreen/slm-host.html";
const pendingHosts = new WeakMap();

export async function ensureOffscreenHost(chromeApi) {
  const api = chromeApi?.offscreen;
  if (!api || !chromeApi.runtime?.sendMessage) {
    throw new Error("PointWise needs Chrome’s offscreen extension support for local inference.");
  }
  if (!pendingHosts.has(api)) {
    const opening = (async () => {
      const exists = chromeApi.runtime.getContexts
        ? (await chromeApi.runtime.getContexts({
          contextTypes: ["OFFSCREEN_DOCUMENT"],
          documentUrls: [chromeApi.runtime.getURL(HOST_PATH)]
        })).length > 0
        : await api.hasDocument?.();
      if (!exists) {
        await api.createDocument({
          url: HOST_PATH,
          reasons: ["WORKERS"],
          justification: "Host local inference independently of the side panel and service worker."
        });
      }
    })().finally(() => pendingHosts.delete(api));
    pendingHosts.set(api, opening);
  }
  await pendingHosts.get(api);
}
