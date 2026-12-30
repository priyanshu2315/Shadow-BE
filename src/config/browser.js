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

// Copies the sound of the other participants to `hear`, as samples from -1 to 1 in a rate of
// `sampleRate`. Bridge plays it as before; the browser stays mute. Silence is left out.
async function copySound(context, origin, { sampleRate, hear }) {
  await context.exposeBinding("shadowHear", (_source, data) => {
    if (typeof data !== "string" || data.length > 50_000) return;
    const bytes = Buffer.from(data, "base64");
    const samples = new Float32Array(Math.floor(bytes.length / 2));
    for (let i = 0; i < samples.length; i += 1) samples[i] = bytes.readInt16LE(i * 2) / 32768;
    hear(samples);
  });
  await context.addInitScript(({ origin, sampleRate }) => {
    const Original = globalThis.RTCPeerConnection;
    if (globalThis.location.origin !== origin || !Original) return;
    const send = globalThis.shadowHear;
    const known = new Set();
    let mixer;

    const createMixer = () => {
      const audio = new globalThis.AudioContext({ sampleRate });
      // Needs no extra script file, which the page could forbid.
      const node = audio.createScriptProcessor(8192, 1, 1);
      let quietBlocks = 0;
      node.onaudioprocess = ({ inputBuffer }) => {
        const input = inputBuffer.getChannelData(0);
        const samples = new Int16Array(input.length);
        let power = 0;
        for (let i = 0; i < input.length; i += 1) {
          power += input[i] ** 2;
          samples[i] = Math.max(-1, Math.min(1, input[i])) * 32767;
        }
        quietBlocks = Math.sqrt(power / input.length) < 0.001 ? quietBlocks + 1 : 0;
        // The end of a word is recognised only in the silence after it.
        if (quietBlocks > 2) return;
        let text = "";
        for (const byte of new Uint8Array(samples.buffer)) text += String.fromCharCode(byte);
        send(globalThis.btoa(text)).catch(() => {});
      };
      node.connect(audio.destination);
      return { audio, node };
    };

    const listen = (track) => {
      if (track.kind !== "audio" || known.has(track)) return;
      known.add(track);
      mixer ??= createMixer();
      const stream = new globalThis.MediaStream([track]);
      // Chromium delivers the sound of a call only while an element plays it.
      const player = new globalThis.Audio();
      player.muted = true;
      player.srcObject = stream;
      player.play().catch(() => {});
      const source = mixer.audio.createMediaStreamSource(stream);
      source.connect(mixer.node);
      track.addEventListener("ended", () => {
        source.disconnect();
        player.srcObject = null;
        known.delete(track);
      });
    };

    globalThis.RTCPeerConnection = class RTCPeerConnection extends Original {
      constructor(...settings) {
        super(...settings);
        this.addEventListener("track", ({ track }) => {
          // A problem here must never disturb the call.
          try {
            listen(track);
          } catch {
            known.delete(track);
          }
        });
      }
    };
  }, { origin, sampleRate });
}

// Opens a separate browser for one Bridge session, so users never share cookies and
// closing it frees everything. The page gets no camera, no microphone and no loudspeaker.
// `sound`: { sampleRate, hear } receives what the others say.
export async function openBrowser(origin, { agentToken, headless = true, allowPreviewTab = false, silentMicrophone = false, sound = null } = {}) {
  const browser = await chromium.launch({
    headless,
    channel: "chromium",
    args: ["--mute-audio", "--deny-permission-prompts", ...(sound ? ["--autoplay-policy=no-user-gesture-required"] : [])],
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
    if (sound) await copySound(context, origin, sound);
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
