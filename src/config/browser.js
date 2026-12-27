import { chromium } from "playwright";

// Bridge reads these strings during startup. Reapply on navigation and if the
// app rewrites its preferences while the room is open. Device access stays denied.
export function keepMediaOff(context, origin) {
  return context.addInitScript((origin) => {
    if (globalThis.location.origin !== origin || globalThis.top !== globalThis) return;
    const restore = () => {
      for (const key of ["micEnabled", "videoEnabled"]) {
        if (globalThis.localStorage.getItem(key) !== "false") globalThis.localStorage.setItem(key, "false");
      }
    };
    restore();
    globalThis.addEventListener("storage", restore);
    globalThis.setInterval(restore, 500);
  }, origin);
}

// Some Bridge versions ask for a microphone before they join, even when muted, and never join
// without one. This hands out an artificial track that is always silent. The browser still has
// no permission for a real microphone, and every request for a camera is refused.
function provideSilentMicrophone(context, origin) {
  return context.addInitScript((origin) => {
    if (globalThis.location.origin !== origin || !globalThis.MediaDevices) return;
    globalThis.MediaDevices.prototype.getUserMedia = async (constraints) => {
      if (!constraints?.audio || constraints.video) throw new DOMException("Permission denied", "NotAllowedError");
      return new globalThis.AudioContext().createMediaStreamDestination().stream;
    };
  }, origin);
}

// Opens a separate browser for one Bridge session, so users never share cookies and
// closing it frees everything. The page gets no camera, no microphone and no sound.
export async function openBrowser(origin, { agentToken, headless = true, allowPreviewTab = false, silentMicrophone = false } = {}) {
  const browser = await chromium.launch({
    headless,
    channel: "chromium",
    args: ["--mute-audio", "--deny-permission-prompts"],
    // worker.js leaves the rooms first and then exits.
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });
  try {
    const context = await browser.newContext({
      permissions: [],
      // Seed only this ephemeral context, before Bridge's first script runs.
      // Never export browser state or add a token to a URL or global request header.
      storageState: agentToken ? {
        cookies: [],
        origins: [{ origin, localStorage: [{ name: "authToken", value: agentToken }] }],
      } : undefined,
      viewport: { width: 1280, height: 800 },
      acceptDownloads: false,
      // A service worker could load pages past the check below.
      serviceWorkers: "block",
    });
    await keepMediaOff(context, origin);
    if (silentMicrophone) await provideSilentMicrophone(context, origin);
    context.setDefaultTimeout(10_000);
    const page = await context.newPage();
    context.on("page", async (popup) => {
      if (!allowPreviewTab || await popup.opener().catch(() => true)) await popup.close().catch(() => {});
    });
    // The page itself may only move between approved Bridge addresses.
    await context.route("**/*", (route) => {
      const request = route.request();
      if (request.isNavigationRequest()) {
        const url = new URL(request.url());
        if (url.origin !== origin || url.username || url.password) return route.abort();
      }
      return route.fallback();
    });
    const guard = (tab) => tab.on("framenavigated", (frame) => {
      if (frame === tab.mainFrame() && new URL(frame.url()).origin !== origin) tab.close().catch(() => {});
    });
    guard(page);
    context.on("page", guard);
    return { browser, page };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
