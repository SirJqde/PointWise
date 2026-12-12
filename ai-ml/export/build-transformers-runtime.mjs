import { readFile, writeFile } from "node:fs/promises";
const root = new URL("./", import.meta.url);
const upstream = new URL("../.cache/browser-runtime/package-transformers/package/dist/transformers.web.js", root);
const output = new URL("./browser/runtime/transformers.web.js", root);
let source = (await readFile(upstream, "utf8")).replaceAll("\r\n", "\n");
function replaceOnce(before, after) {
  if (source.split(before).length !== 2) throw new Error("Pinned Transformers.js source no longer matches: " + before);
  source = source.replace(before, after);
}
replaceOnce('from "onnxruntime-web/webgpu";', 'from "./ort.webgpu.mjs";');
replaceOnce('from "onnxruntime-common";', 'from "./ort.webgpu.mjs";');
// Serialize access without retaining the last run's feeds/outputs in the queue.
replaceOnce('return apis.IS_WEB_ENV ? webInferenceChain = webInferenceChain.then(run) : run();',
  `if (!apis.IS_WEB_ENV) return run();
  const pending = webInferenceChain.then(run);
  webInferenceChain = pending.then(() => {}, () => {});
  return pending;`);
replaceOnce('async function _get_file_metadata(path_or_repo_id, filename, options) {\n',
  'async function _get_file_metadata(path_or_repo_id, filename, options) {\n' +
  '  const knownSize = env.pointwiseModelLoading?.expectedSize(filename);\n' +
  '  if (knownSize !== undefined) return { exists: true, size: knownSize, fromCache: false };\n');
replaceOnce('      if (!options.progress_callback) {\n        buffer = new Uint8Array(await response.arrayBuffer());',
  '      const external = await env.pointwiseModelLoading?.external(filename, response);\n' +
  '      if (external !== undefined) {\n        buffer = external;\n' +
  '      } else if (!options.progress_callback) {\n        buffer = new Uint8Array(await response.arrayBuffer());');
replaceOnce(
  'async function constructSessions(pretrained_model_name_or_path, names, options, cache_sessions = void 0) {\n',
  `async function constructSessions(pretrained_model_name_or_path, names, options, cache_sessions = void 0) {
  if (env.pointwiseModelLoading) {
    const sessions = {};
    const notify = env.pointwiseModelLoading.emit;
    try {
      for (const [name, filename] of Object.entries(names)) {
        await notify({ stage: "asset-loading", session: name });
        const { buffer_or_path, session_options, session_config } = await getSession(
          pretrained_model_name_or_path, filename, options, cache_sessions?.[name] ?? false, name
        );
        let detachedBytes;
        try {
          await notify({ stage: "session-initializing", session: name });
          sessions[name] = await createInferenceSession(buffer_or_path, session_options, session_config);
        } finally {
          detachedBytes = env.pointwiseModelLoading.release(session_options.externalData);
          delete session_options.externalData;
        }
        await notify({ stage: "session-ready", session: name, detachedBytes });
      }
      return sessions;
    } catch (error) {
      await Promise.allSettled(Object.values(sessions).map(session => session.release()));
      throw error;
    }
  }
`);
await writeFile(output, source);
