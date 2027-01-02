import { chromium } from "playwright";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

// Synthetic tokens only. No real network requests, API keys or employee login.
const key = randomBytes(32);
export const token = (claims) => jwt.sign(claims, key);
export const AGENT_TOKEN = token({ agent: true });
export const site = { hasStatus: true, foreignRequests: 0, unexpectedUrls: 0 };
export const rooms = new Map();

export function openFakeRoom(code, input = {}) {
  const room = {
    state: "ready", afterJoin: "joined", shownAs: "assistant", microphone: "off",
    camera: "off", joins: 0, people: 0, ...input,
  };
  rooms.set(code, room);
  return room;
}

// Another participant who speaks: the sound arrives over a real WebRTC connection.
const speak = async (file, name) => {
  const audio = new globalThis.AudioContext();
  const sound = await audio.decodeAudioData(await (await fetch("/sound/" + file)).arrayBuffer());
  const player = new globalThis.AudioBufferSourceNode(audio, { buffer: sound });
  const microphone = audio.createMediaStreamDestination();
  player.connect(microphone);
  const [other, own] = [new globalThis.RTCPeerConnection(), new globalThis.RTCPeerConnection()];
  other.onicecandidate = ({ candidate }) => own.addIceCandidate(candidate);
  // Like the real Bridge, which knows the participant of every sound track.
  own.ontrack = ({ track }) => {
    const sources = globalThis.CLIENT?.developmentAudioSources?.() ?? [];
    sources.push({ track_id: track.id, display_name: name, audio_kind: "microphone" });
    globalThis.CLIENT = { ...globalThis.CLIENT, developmentAudioSources: () => sources };
  };
  own.onicecandidate = ({ candidate }) => other.addIceCandidate(candidate);
  own.onconnectionstatechange = () => { if (own.connectionState === "connected") setTimeout(() => player.start(), 500); };
  other.addTrack(microphone.stream.getTracks()[0], microphone.stream);
  await other.setLocalDescription(await other.createOffer());
  await own.setRemoteDescription(other.localDescription);
  await own.setLocalDescription(await own.createAnswer());
  await other.setRemoteDescription(own.localDescription);
};

const app = (code) => `
  <main></main>
  <script>
    globalThis.initialMedia = [localStorage.getItem("micEnabled"), localStorage.getItem("videoEnabled")];
    const root = document.querySelector("main");
    const token = localStorage.getItem("authToken");
    const code = ${JSON.stringify(code)};
    const speak = ${speak};
    let hasSpoken = false;
    let photoStream;
    const act = async (action) => { await fetch("/api/" + action + "/" + code, { method: "POST" }); };
    async function load() {
      const result = await fetch("/api/agent", { method: "POST", body: token });
      if (!result.ok) { root.innerHTML = '<span class="guest">Guest</span>'; return; }
      if (!(await result.text())) return;
      const manualPhoto = ${JSON.stringify(Boolean(rooms.get(code)?.manualPhoto))};
      if (localStorage.getItem("videoEnabled") === "true" && !manualPhoto) {
        photoStream = await navigator.mediaDevices.getUserMedia({ video: true });
        globalThis.testPhotoStream = photoStream;
      }
      const direct = ${JSON.stringify(Boolean(rooms.get(code)?.direct))};
      // Like the real Bridge: without a microphone it draws the room but never joins.
      let hasMicrophone = false;
      if (direct) {
        hasMicrophone = await navigator.mediaDevices.getUserMedia({ audio: true }).then(() => true, () => false);
        if (hasMicrophone) await act("open");
      }
      if (!code) {
        root.innerHTML = '<span class="account">AGENT1001</span><span class="agent">Agent</span>';
        return;
      }
      let previous;
      const update = async () => {
        const room = await (await fetch("/api/room/" + code)).json();
        if (photoStream && !room.disablePhoto) room.camera = "on";
        if (direct && !hasMicrophone) room.state = "joined";
        if (direct) globalThis.CLIENT = { ...globalThis.CLIENT, _joined: hasMicrophone && room.state === "joined" && !room.isUnconfirmed };
        if (room.speech && room.state === "joined" && !hasSpoken) {
          hasSpoken = true;
          // A file for one person without a name, or { name: file }.
          if (typeof room.speech === "string") speak(room.speech);
          else for (const [name, file] of Object.entries(room.speech)) speak(file, name);
        }
        if (JSON.stringify(room) === previous) return;
        previous = JSON.stringify(room);
        // Like the real Bridge while somebody shares a screen and the mouse does not move.
        root.style.opacity = room.isFaded ? 0 : 1;
        if (direct && room.state === "removed") { location.href = "/"; return; }
        root.innerHTML = '<span class="account">' + (room.identifier || "AGENT1001") + '</span>' +
          (room.shownAs === "assistant" ? '<span class="agent">Agent</span>' : '') +
          (direct && room.state === "joined" && room.name ? '<span class="self-name">' + room.name + '</span>' : '') +
          '<span class="mic-' + room.microphone + '">Microphone</span>' +
          '<span class="cam-' + room.camera + '">Camera</span>' +
          '<span class="' + room.state + '">' + room.state + '</span>' +
          '<button class="' + (room.state === "ready" ? "join" : "leave") + '">Action</button>';
        root.querySelector("button").onclick = (e) => act(e.target.className);
        if (manualPhoto && root.querySelector(".cam-off")) root.querySelector(".cam-off").onclick = async () => {
          photoStream = await navigator.mediaDevices.getUserMedia({ video: true });
          globalThis.testPhotoStream = photoStream;
          previous = null;
        };
      };
      await update();
      setInterval(update, 100);
    }
    load();
  </script>`;

function answer(request) {
  const url = new URL(request.url());
  const [, , action, code] = url.pathname.split("/");
  const room = rooms.get(code);
  if (url.pathname === "/" || url.pathname === "/room") {
    if ([...url.searchParams.keys()].some((key) => key !== "roomId")) site.unexpectedUrls++;
    return { contentType: "text/html", body: app(url.searchParams.get("roomId")) };
  }
  if (url.pathname.startsWith("/sound/")) return { body: readFileSync(`tests/sounds/${url.pathname.slice(7)}`) };
  if (action === "agent") return { status: request.postData() === AGENT_TOKEN ? 200 : 401, body: site.hasStatus ? "accepted" : "" };
  if (action === "room") return { json: room ?? { state: "not-found" } };
  if (action === "join") Object.assign(room, { joins: room.joins + 1, people: room.people + 1, state: room.afterJoin });
  // A public room without a Join button. A private one still shows its button first.
  if (action === "open" && room.state === "ready" && !room.isPrivate) {
    Object.assign(room, { joins: room.joins + 1, people: room.people + 1, state: room.afterJoin });
  }
  if (action === "leave") Object.assign(room, { people: room.people - 1, state: "ready" });
  return { body: "" };
}

export const browsers = new Set();

const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  // Local peers in these tests do not need multicast DNS (which restricted Windows
  // test environments may block). This flag is never used by production browsers.
  const browser = await launch({ ...options, args: [...(options.args ?? []), "--disable-features=WebRtcHideLocalIpsWithMdns"] });
  browsers.add(browser);
  browser.on("disconnected", () => browsers.delete(browser));
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (settings) => {
    const context = await newContext(settings);
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === "https://bridge.example.com") {
        return route.fulfill(answer(route.request()));
      }
      site.foreignRequests += 1;
      return route.abort();
    });
    return context;
  };
  return browser;
};
