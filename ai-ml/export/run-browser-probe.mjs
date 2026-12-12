import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { join } from "node:path";

const [browserExe, mode = "capability"] = process.argv.slice(2);
if (!browserExe || !["capability", "generate"].includes(mode)) throw new Error("Pass an installed Chromium executable and capability or generate");
const root = fileURLToPath(new URL("./browser/", import.meta.url));
const profiles = fileURLToPath(new URL("../.cache/browser-profiles/", import.meta.url));
await mkdir(profiles, { recursive: true });
const profile = await mkdtemp(join(profiles, "offline-"));
const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
const id = createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex").slice(0, 32)
  .replace(/./g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)));
const child = spawn(browserExe, ["--headless=new", "--no-first-run", "--no-default-browser-check",
  "--disable-background-networking", "--disable-component-update", "--disable-sync",
  "--host-resolver-rules=MAP * ~NOTFOUND", "--enable-logging=stderr",
  "--user-data-dir=" + profile, "--disable-extensions-except=" + root, "--load-extension=" + root,
  "chrome-extension://" + id + "/smoke.html?probe=" + mode], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let buffer = "";
let diagnostics = [];
await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => {
    child.kill();
    reject(new Error("No extension probe result. Chromium output:\n" + diagnostics.join("\n")));
  }, mode === "generate" ? 240000 : 30000);
  child.on("error", error => { clearTimeout(timeout); reject(error); });
  child.on("exit", code => { clearTimeout(timeout); reject(new Error("Chromium exited before reporting: " + code + "\n" + diagnostics.join("\n"))); });
  child.stderr.on("data", chunk => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      const match = line.match(/POINTWISE_PROBE (\{.*\})", source: chrome-extension:/);
      if (match) {
        clearTimeout(timeout);
        const result = JSON.parse(match[1]);
        console.log(JSON.stringify({ mode, ...result }, null, 2));
        child.kill();
        resolve();
        if (result.error || result.passed === false) process.exitCode = 1;
        break;
      }
      diagnostics = [...diagnostics.slice(-19), line];
    }
  });
});
