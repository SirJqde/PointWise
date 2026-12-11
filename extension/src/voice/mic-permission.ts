import { DEFAULT_VOICE_LANGUAGE } from "./config.js";
import { getVoiceStrings } from "./strings.js";

export type MicPermissionCheckResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "unsupported" | "denied" | "prompt_blocked";
      readonly needsTabWorkaround: boolean;
    };

interface NavigatorLike {
  permissions?: {
    query?(descriptor: { name: string }): Promise<{ state: string }>;
  };
  mediaDevices?: {
    getUserMedia?(constraints: { audio: boolean }): Promise<{ getTracks(): Array<{ stop(): void }> }>;
  };
}

interface ChromeLike {
  runtime?: {
    getURL?(path: string): string;
  };
  tabs?: {
    create?(props: { url: string; active?: boolean }): Promise<unknown> | void;
  };
}

export async function queryMicPermissionState(
  nav: NavigatorLike | undefined = globalThis.navigator as NavigatorLike | undefined
): Promise<"granted" | "denied" | "prompt" | "unknown"> {
  try {
    const status = await nav?.permissions?.query?.({ name: "microphone" });
    if (status?.state === "granted" || status?.state === "denied" || status?.state === "prompt") {
      return status.state;
    }
  } catch {
    // Permissions API query for microphone may throw in restricted contexts.
  }
  return "unknown";
}

/**
 * Checks early whether the current context (e.g. Chrome Side Panel) can obtain mic access.
 * Immediately stops any obtained MediaStream tracks without recording or storing audio.
 */
export async function ensureMicAccessOrReportWorkaround(
  nav: NavigatorLike | undefined = globalThis.navigator as NavigatorLike | undefined
): Promise<MicPermissionCheckResult> {
  if (typeof nav?.mediaDevices?.getUserMedia !== "function") {
    return { ok: false, reason: "unsupported", needsTabWorkaround: false };
  }

  const permState = await queryMicPermissionState(nav);
  if (permState === "denied") {
    return { ok: false, reason: "denied", needsTabWorkaround: true };
  }

  try {
    const stream = await nav.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) {
      track.stop();
    }
    return { ok: true };
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (permState === "prompt" || permState === "unknown" || name === "NotAllowedError" || name === "AbortError") {
      return { ok: false, reason: "prompt_blocked", needsTabWorkaround: true };
    }
    return { ok: false, reason: "denied", needsTabWorkaround: false };
  }
}

export async function openMicPermissionTab(
  chromeApi: ChromeLike | undefined = (globalThis as { chrome?: ChromeLike }).chrome,
  win: { open?(url: string, target?: string, features?: string): unknown } | undefined = globalThis.window
): Promise<boolean> {
  const url = chromeApi?.runtime?.getURL?.("src/voice/mic-permission.html") || "./mic-permission.html";
  if (typeof chromeApi?.tabs?.create === "function") {
    await chromeApi.tabs.create({ url, active: true });
    return true;
  }
  if (typeof win?.open === "function") {
    win.open(url, "_blank", "noopener");
    return true;
  }
  return false;
}

export function initMicPermissionPage(
  doc: Document = globalThis.document,
  nav: NavigatorLike | undefined = globalThis.navigator as NavigatorLike | undefined
): void {
  const strings = getVoiceStrings(DEFAULT_VOICE_LANGUAGE).micTab;
  const titleEl = doc.getElementById("pw-mic-title");
  const descEl = doc.getElementById("pw-mic-desc");
  const btn = doc.getElementById("pw-mic-grant") as HTMLButtonElement | null;
  const statusEl = doc.getElementById("pw-mic-status");

  if (titleEl) titleEl.textContent = strings.title;
  if (descEl) descEl.textContent = strings.description;
  if (btn) btn.textContent = strings.grantButton;

  btn?.addEventListener("click", async () => {
    if (!statusEl) return;
    if (typeof nav?.mediaDevices?.getUserMedia !== "function") {
      statusEl.textContent = strings.unsupportedMessage;
      statusEl.dataset.kind = "error";
      return;
    }
    try {
      const stream = await nav.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) {
        track.stop();
      }
      statusEl.textContent = strings.grantedMessage;
      statusEl.dataset.kind = "ok";
    } catch {
      statusEl.textContent = strings.deniedMessage;
      statusEl.dataset.kind = "error";
    }
  });
}

if (typeof document !== "undefined" && document.getElementById("pw-mic-grant")) {
  initMicPermissionPage();
}
