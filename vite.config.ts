import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { build as esbuild } from "esbuild";
import { defineConfig, type Plugin } from "vite";
import { crx } from "@crxjs/vite-plugin";
import manifest from "./manifest.json";

function bundleClassicContentScript(): Plugin {
  const entry = resolve("content/content-main.ts");
  const outFile = resolve("dist/content/content-main.js");
  return {
    name: "pointwise-classic-content-script",
    buildStart() {
      for (const dir of ["content", "lib"]) {
        const fullDir = resolve(dir);
        if (!existsSync(fullDir)) continue;
        for (const name of readdirSync(fullDir)) {
          if (name.endsWith(".ts")) this.addWatchFile(resolve(fullDir, name));
        }
      }
    },
    async writeBundle() {
      mkdirSync(dirname(outFile), { recursive: true });
      await esbuild({
        entryPoints: [entry],
        outfile: outFile,
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "chrome120",
        minify: true,
        treeShaking: true,
      });
    },
  };
}

export default defineConfig({
  plugins: [crx({ manifest }), bundleClassicContentScript()],
  build: {
    rollupOptions: {
      input: {
        popup: "popup/popup.html",
        sandbox: "sandbox/sandbox.html",
        offscreen: "offscreen.html",
      },
      output: {
        entryFileNames: "assets/[name]-[hash].js",
      },
    },
  },
});
