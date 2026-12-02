import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { crx } from "@crxjs/vite-plugin";
import manifest from "./manifest.json";

function copyPointFlowClassicAssets(): Plugin {
  return {
    name: "pointflow-classic-assets",
    buildStart() {
      for (const dir of ["content", "icons"]) {
        const fullDir = resolve(dir);
        if (!existsSync(fullDir)) continue;
        for (const name of readdirSync(fullDir)) {
          if (name.endsWith(".js") || name.endsWith(".css") || name.endsWith(".png")) {
            this.addWatchFile(resolve(fullDir, name));
          }
        }
      }
    },
    writeBundle() {
      // Ensure classic content scripts & styles exist at exact paths for chrome.scripting fallback injection
      const contentOut = resolve("dist/content");
      mkdirSync(contentOut, { recursive: true });
      for (const name of readdirSync(resolve("content"))) {
        if (name.endsWith(".js") || name.endsWith(".css")) {
          copyFileSync(resolve("content", name), resolve(contentOut, name));
        }
      }

      // Ensure extension icons exist at dist/icons/*
      const iconsOut = resolve("dist/icons");
      mkdirSync(iconsOut, { recursive: true });
      for (const name of readdirSync(resolve("icons"))) {
        if (name.endsWith(".png")) {
          copyFileSync(resolve("icons", name), resolve(iconsOut, name));
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [crx({ manifest }), copyPointFlowClassicAssets()],
  build: {
    rollupOptions: {
      input: {
        sidepanel: "sidepanel/sidepanel.html",
        offscreen: "offscreen.html",
      },
      output: {
        entryFileNames: "assets/[name]-[hash].js",
      },
    },
  },
});
