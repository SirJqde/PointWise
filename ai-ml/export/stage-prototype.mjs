import { copyFile, cp, link, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const here = new URL("./", import.meta.url);
const base = new URL("browser/", here);
const modelName = "gemma-4-E2B-it-ONNX";
const modelArg = process.argv[2];
if (!modelArg) throw new Error("Pass the model directory or --pretrained for the base diagnostic build");
const pretrained = modelArg === "--pretrained";
const out = new URL(pretrained ? "../.cache/pointwise-webgpu-pretrained/" : "../.cache/pointwise-webgpu/", here);
const input = pretrained ? new URL("models/" + modelName + "/", base) : pathToFileURL(resolve(modelArg) + "/");
const directories = ["runtime/", "shared/config/", "shared/evaluation/", "extension/src/model/"];
await stat(new URL("runtime/transformers.web.js", base));
await stat(new URL("shared/config/tasks.mjs", base));
for (const name of ["embed_tokens", "decoder_model_merged"]) {
  await stat(new URL("onnx/" + name + "_q4f16.onnx", input));
  await stat(new URL("onnx/" + name + "_q4f16.onnx_data", input));
}
if (!pretrained) {
  const provenance = JSON.parse(await readFile(new URL("pointwise_export.json", input), "utf8"));
  if (!provenance.adapter_sha256 || !provenance.matrices_patched?.length) throw new Error("Expected a PointWise export manifest");
}
await mkdir(out, { recursive: false });
await cp(new URL("../../extension/", here), out, { recursive: true });
const local = new URL("gemma-local/", out);
await mkdir(local);
for (const path of directories) await cp(new URL(path, base), new URL(path, local), { recursive: true });
for (const name of ["engine.js", "guard.js", "model-loading.js"]) {
  await copyFile(new URL(name, base), new URL(name, local));
}
const stagedModel = new URL("models/" + modelName + "/", local);

async function stageModel(source, destination) {
  await mkdir(destination, { recursive: true });
  for (const item of await readdir(source, { withFileTypes: true })) {
    const from = new URL(item.name + (item.isDirectory() ? "/" : ""), source);
    const to = new URL(item.name + (item.isDirectory() ? "/" : ""), destination);
    if (item.isDirectory()) await stageModel(from, to);
    else if (item.isFile() && !item.name.endsWith(".part")) {
      try { await link(from, to); }
      catch (error) {
        if (error.code !== "EXDEV") throw error;
        await copyFile(from, to);
      }
    } else if (!item.isFile()) throw new Error("Only regular model files are supported: " + item.name);
  }
}

await stageModel(input, stagedModel);
await copyFile(new URL("integration/model-registry.js", here), new URL("src/model/model-registry.js", out));
await copyFile(new URL("integration/slm-host.js", here), new URL("src/offscreen/slm-host.js", out));
const manifestUrl = new URL("manifest.json", out);
const manifest = JSON.parse(await readFile(manifestUrl, "utf8"));
manifest.name = pretrained ? "PointWise Gemma (pretrained diagnostic)" : "PointWise Gemma (fine-tuned prototype)";
manifest.host_permissions = manifest.host_permissions.filter(permission => !permission.includes("googleapis.com"));
manifest.content_security_policy = {
  extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; connect-src 'self' https://*.gov.in https://*.nic.in https://*.org.in"
};
await writeFile(manifestUrl, JSON.stringify(manifest, null, 2) + "\n");
console.log(out.href);
