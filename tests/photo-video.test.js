import "./live-env.js";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openBrowser } from "../src/config/browser.js";
import { enterRoom, findRoomProblem, leaveRoom, openRoom, readStatus } from "../src/services/bridge-page.service.js";
import { AGENT_TOKEN, browsers, openFakeRoom } from "./fake-bridge.js";
import { makePhotos } from "./photo-fixture.js";

let photos;
before(async () => { photos = await makePhotos(); });
after(async () => { await Promise.all([...browsers].map((browser) => browser.close())); });

test("photo camera sends changing pixels and the Agent banner through a real WebRTC connection", { timeout: 45_000 }, async () => {
  openFakeRoom("photo-test", { state: "joined" });
  const origin = "https://bridge.example.com";
  const url = `${origin}/room?roomId=photo-test`;
  const { browser, page } = await openBrowser(origin, { agentToken: AGENT_TOKEN, photoGallery: { photos, frameDurationMs: 180 } });
  try {
    await page.goto(url);
    await page.waitForSelector(".cam-on");
    const status = await readStatus(page);
    assert.equal(status.photoVideoReady, true);
    assert.equal(findRoomProblem(page, status, url, "AGENT1001"), null);
    const received = await page.evaluate(async () => {
      const stream = globalThis.testPhotoStream;
      const sender = new globalThis.RTCPeerConnection();
      const receiver = new globalThis.RTCPeerConnection();
      const ice = { candidates: 0, errors: [] };
      sender.onicecandidate = ({ candidate }) => { if (candidate) { ice.candidates++; receiver.addIceCandidate(candidate).catch((error) => ice.errors.push(error.message)); } };
      receiver.onicecandidate = ({ candidate }) => { if (candidate) { ice.candidates++; sender.addIceCandidate(candidate).catch((error) => ice.errors.push(error.message)); } };
      const video = globalThis.document.createElement("video");
      video.muted = true;
      video.autoplay = true;
      globalThis.document.body.append(video);
      const trackReceived = new Promise((resolve) => { receiver.ontrack = ({ streams }) => { video.srcObject = streams[0]; resolve(); }; });
      sender.addTrack(stream.getVideoTracks()[0], stream);
      await sender.setLocalDescription(await sender.createOffer());
      await receiver.setRemoteDescription(sender.localDescription);
      await receiver.setLocalDescription(await receiver.createAnswer());
      await sender.setRemoteDescription(receiver.localDescription);
      await trackReceived;
      await Promise.race([video.play(), new Promise((_, reject) => setTimeout(() => reject(new Error(`No video frames: ${sender.connectionState}/${receiver.connectionState}; gathering ${sender.iceGatheringState}/${receiver.iceGatheringState}; candidates ${JSON.stringify(ice)}`)), 8000))]);
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const colours = new Set();
      let banner = false;
      let card = false;
      const end = Date.now() + 4200;
      while (Date.now() < end) {
        ctx.drawImage(video, 0, 0);
        const [r, g, b] = ctx.getImageData(20, 20, 1, 1).data;
        if (r > 180 && g < 80 && b < 80) colours.add("red");
        if (g > 180 && r < 80 && b < 80) colours.add("green");
        if (b > 180 && r < 80 && g < 80) colours.add("blue");
        if (r < 80 && g < 100 && b < 100) card = true;
        const lower = ctx.getImageData(18, 324, 240, 26).data;
        let whites = 0;
        for (let i = 0; i < lower.length; i += 4) if (lower[i] > 200 && lower[i + 1] > 200 && lower[i + 2] > 200) whites++;
        if (whites > 40) banner = true;
        await new Promise((resolve) => setTimeout(resolve, 75));
      }
      const stats = [...(await receiver.getStats()).values()].find((entry) => entry.type === "inbound-rtp" && entry.kind === "video");
      sender.close(); receiver.close(); video.remove();
      return { colours: [...colours], banner, card, frames: stats?.framesDecoded };
    });
    assert.ok(received.colours.length >= 2, JSON.stringify(received));
    assert.equal(received.banner, true);
    assert.equal(received.card, true);
    assert.ok(received.frames > 10);
    await page.evaluate(() => globalThis.testPhotoStream.getTracks().forEach((track) => track.stop()));
    assert.equal(findRoomProblem(page, await readStatus(page), url, "AGENT1001"), "MEDIA_UNCONFIRMED");
  } finally { await browser.close(); }
});

test("the photo source supplies independent tracks and silent audio, then recreates after navigation", async () => {
  const { browser, page } = await openBrowser("https://bridge.example.com", { agentToken: AGENT_TOKEN, photoGallery: { photos, frameDurationMs: 180 } });
  try {
    await page.goto("https://bridge.example.com/");
    const result = await page.evaluate(async () => {
      const a = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      const b = await navigator.mediaDevices.getUserMedia({ video: true });
      a.getTracks().forEach((track) => track.stop());
      return { independent: b.getVideoTracks()[0].readyState, kinds: a.getTracks().map((track) => track.kind).sort(), ready: globalThis.shadowPhotoVideoStatus().ready };
    });
    assert.deepEqual(result, { independent: "live", kinds: ["audio", "video"], ready: true });
    await page.reload();
    await page.waitForFunction(() => globalThis.shadowPhotoVideoStatus?.().ready);
    assert.equal(await page.evaluate(() => localStorage.getItem("micEnabled")), "false");
  } finally { await browser.close(); }
});

test("photo prejoin turns on the configured camera action when Bridge ignores its initial preference", async () => {
  const room = openFakeRoom("manual-photo", { manualPhoto: true });
  const url = "https://bridge.example.com/room?roomId=manual-photo";
  const { browser, page } = await openBrowser("https://bridge.example.com", { agentToken: AGENT_TOKEN, photoGallery: { photos, frameDurationMs: 180 } });
  try {
    assert.equal(await openRoom(page, url, "AGENT1001"), null);
    assert.equal((await readStatus(page)).photoVideoReady, true);
    assert.equal((await enterRoom(page, url, "AGENT1001")).state, "ADMITTED");
    assert.equal(room.people, 1);
    await leaveRoom(page);
    assert.equal(room.people, 0);
  } finally { await browser.close(); }
});
