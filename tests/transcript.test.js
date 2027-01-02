import "./live-env.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { cleanName } from "../src/config/browser.js";
import { runStep } from "../src/services/call-execution.service.js";
import { chooseLanguage } from "../src/services/hindi.service.js";
import { isAvailable } from "../src/services/transcriber.service.js";
import { createSplitter } from "../src/utils/speech-splitter.js";
import { AGENT_TOKEN, browsers, openFakeRoom } from "./fake-bridge.js";
import { createUser, prisma, stop } from "./helpers.js";

after(stop);

const RATE = 16_000;
const MINUTE = 60_000;
const skip = isAvailable() ? false : "Install the speech model: npm run models:install -- transcriber";

const tone = (seconds, volume) =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => volume * Math.sin(i / 5));

// Hears the pieces one after another, in blocks as they arrive from a call.
function split(...pieces) {
  const parts = [];
  const splitter = createSplitter(RATE, (part) => parts.push(part));
  const all = pieces.flatMap((piece) => [...piece]);
  for (let at = 0; at < all.length; at += 8192) {
    const block = Float32Array.from(all.slice(at, at + 8192));
    splitter.hear(block, ((at + block.length) / RATE) * 1000);
  }
  splitter.flush();
  return parts;
}
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 400, `${actual} is not near ${expected}`);

test("the sound is cut at pauses, with the right times", () => {
  const parts = split(tone(2, 0.5), tone(1.5, 0), tone(1, 0.5), tone(1, 0));
  assert.equal(parts.length, 2);
  near(parts[0].startedAt, 0);
  near(parts[1].startedAt, 3500);
  near(parts[1].endedAt, 5200);
});

test("silence, noise and clicks are no speech, but a quiet voice is", () => {
  assert.equal(split(tone(3, 0)).length, 0);
  assert.equal(split(tone(3, 0.001)).length, 0);
  assert.equal(split(tone(0.05, 0.5), tone(1, 0)).length, 0);
  assert.equal(split(tone(2, 0.02), tone(1, 0)).length, 1);
});

test("somebody who never pauses is cut without losing sound", () => {
  const parts = split(tone(60, 0.5));
  assert.ok(parts.length >= 3);
  for (const { samples } of parts) assert.ok(samples.length <= 25.1 * RATE);
  const total = parts.reduce((sum, { samples }) => sum + samples.length, 0);
  assert.ok(Math.abs(total - 60 * RATE) <= 1024);
});

test("the noise of one microphone is no speech while somebody else speaks", () => {
  const loudness = { level: 0 };
  const parts = [];
  const [speaker, noise] = ["speaker", "noise"].map((name) => createSplitter(RATE, () => parts.push(name), loudness));
  for (let at = 0; at < 6; at += 1) {
    speaker.hear(tone(0.5, 0.5), at * 500);
    noise.hear(tone(0.5, 0.01), at * 500);
  }
  speaker.flush();
  noise.flush();
  assert.deepEqual(parts, ["speaker"]);
});

test("a sentence counts as English only when the detector is sure enough", () => {
  const english = (probability) => ({ language: "en", probability });
  assert.equal(chooseLanguage(english(0.7), 8, "hi"), "en");
  assert.equal(chooseLanguage(english(0.55), 8, "hi"), "hi");
  // A short "okay" says little.
  assert.equal(chooseLanguage(english(0.8), 1, "hi"), "hi");
  assert.equal(chooseLanguage(english(0.55), 8, "en"), "en");
  // Hindi mixed with English is often found with a low probability.
  assert.equal(chooseLanguage({ language: "hi", probability: 0.1 }, 3, "en"), "hi");
  assert.equal(chooseLanguage(null, 1, "en"), "en");
});

test("names that participants chose are cleaned", () => {
  assert.equal(cleanName("  Rahul\n\u0000 Sharma "), "Rahul Sharma");
  assert.equal(cleanName("राहुल"), "राहुल");
  assert.equal(cleanName("x".repeat(500)).length, 100);
  for (const nothing of [undefined, null, 5, " ", {}]) assert.equal(cleanName(nothing), null);
});

async function until(check, what, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(200);
  }
  throw new Error(`Did not happen: ${what}`);
}

async function startCall(speech, mentionNames = []) {
  const code = `room-${randomUUID().slice(0, 8)}`;
  openFakeRoom(code, { speech });
  const user = await createUser({ connected: false });
  await prisma.simulationState.update({ where: { userId: user.id }, data: { clockOffsetMs: 0n } });
  await user.api("PATCH", "/users/me", { mentionNames });
  await user.api("PUT", "/bridge/connection", { agentToken: AGENT_TOKEN });
  const tomorrow = new Date(Date.now() + 36 * 60 * MINUTE).toISOString().slice(0, 10);
  const schedule = await user.create({ startDate: tomorrow, meetingUrl: `https://bridge.example.com/room?roomId=${code}` });
  const { id } = schedule.nextCall;
  const now = new Date();
  await prisma.call.update({ where: { id }, data: { startAt: now, endAt: new Date(now.getTime() + 30 * MINUTE) } });
  await runStep({ callId: id, type: "START" }, now);
  return { user, id };
}

test("the text of a call is saved, also without names, and only its owner can read it", { skip }, async () => {
  const { user, id } = await startCall("other-names.wav");
  const read = async () => (await user.api("GET", `/calls/${id}/transcript`)).parts;
  const parts = await until(async () => {
    const saved = await read();
    return saved.length > 0 && saved;
  }, "a part is saved while the call runs");
  assert.match(parts.map(({ text }) => text).join(" "), /could you share the design/i);
  assert.equal(parts[0].speaker, null);
  assert.ok(Date.parse(parts[0].startedAt) < Date.parse(parts[0].endedAt));

  const stranger = await createUser({ connected: false });
  await stranger.api("GET", `/calls/${id}/transcript`, undefined, 404);

  await user.api("POST", `/calls/${id}/leave`);
  await until(() => browsers.size === 0, "the browser is closed");
  await prisma.call.update({ where: { id }, data: { startAt: new Date(Date.now() - MINUTE) } });
  await user.api("DELETE", `/calls/${id}`, undefined, 204);
  assert.equal(await prisma.transcriptPart.count({ where: { callId: id } }), 0);
});

test("the text says who spoke, also when two people speak at the same time", { skip }, async () => {
  const { user, id } = await startCall({ "Rahul Sharma": "other-names.wav", Meera: "priyanshu.wav" });
  const parts = await until(async () => {
    const saved = (await user.api("GET", `/calls/${id}/transcript`)).parts;
    return new Set(saved.map(({ speaker }) => speaker)).size === 2 && saved;
  }, "both people are in the text");
  const textOf = (name) => parts.filter(({ speaker }) => speaker === name).map(({ text }) => text).join(" ");
  assert.match(textOf("Rahul Sharma"), /could you share the design/i);
  assert.match(textOf("Meera"), /^I think/);
  await user.api("POST", `/calls/${id}/leave`);
  await until(() => browsers.size === 0, "the browser is closed");
});

test("the sentence with the name is saved although Shadow leaves in the middle of it", { skip }, async () => {
  const { user, id } = await startCall("priyanshu.wav", ["Priyanshu"]);
  await until(async () => (await user.api("GET", `/calls/${id}`)).mentions.length === 1, "the name is heard");
  const [part] = await until(async () => {
    const { parts } = await user.api("GET", `/calls/${id}/transcript`);
    return parts.length > 0 && parts;
  }, "the sentence is saved");
  assert.match(part.text, /^I think/);
  await user.api("POST", `/calls/${id}/leave`);
  await until(() => browsers.size === 0, "the browser is closed");
});
