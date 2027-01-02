import "./direct-env.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { openBrowser } from "../src/config/browser.js";
import { runStep } from "../src/services/call-execution.service.js";
import * as clockService from "../src/services/clock.service.js";
import { browsers, openFakeRoom, AGENT_TOKEN } from "./fake-bridge.js";
import { createUser, prisma, stop } from "./helpers.js";
import { makePhotos } from "./photo-fixture.js";

// Bridge without a Join button and without an agent badge. The agent is recognised by the
// word "Agent" in its own name tile, right after the page has entered the room.

after(stop);

const MINUTE = 60_000;
const find = (id) => prisma.call.findUnique({ where: { id }, include: { connections: true } });

async function until(check, what, ms = 25_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error(`Did not happen: ${what}`);
}
const untilStatus = (id, status) =>
  until(async () => {
    const call = await find(id);
    return call.status === status && call;
  }, `status ${status}`);

async function startCall(input, photos) {
  const code = `room-${randomUUID().slice(0, 8)}`;
  const room = openFakeRoom(code, { direct: true, name: "Agent - Test User", ...input });
  const user = await createUser({ connected: false });
  await clockService.set(user.id, new Date());
  await prisma.simulationState.update({ where: { userId: user.id }, data: { clockOffsetMs: 0n } });
  await user.api("PUT", "/bridge/connection", { agentToken: AGENT_TOKEN });
  const gallery = photos ? await user.api("POST", "/photo-galleries", { name: "Office", photos }, 201) : null;
  const tomorrow = new Date(Date.now() + 36 * 60 * MINUTE).toISOString().slice(0, 10);
  const schedule = await user.create({ startDate: tomorrow, meetingUrl: `https://bridge.example.com/room?roomId=${code}`, photoGalleryId: gallery?.id ?? null });
  const { id } = schedule.nextCall;
  const now = new Date();
  await prisma.call.update({ where: { id }, data: { startAt: now, endAt: new Date(now.getTime() + 30 * MINUTE) } });
  await runStep({ callId: id, type: "START" }, now);
  return { id, room, user, call: await find(id) };
}

const leave = async ({ user, id, room }) => {
  await user.api("POST", `/calls/${id}/leave`);
  await until(() => room.people === 0 && browsers.size === 0, "the browser is closed");
};

test("scheduled photo gallery joins direct Bridge with video and leaves when its generated track ends", async () => {
  const started = await startCall({ manualPhoto: true }, await makePhotos());
  assert.equal(started.call.status, "IN_PROGRESS");
  const page = [...browsers][0].contexts()[0].pages()[0];
  assert.equal(await page.evaluate(() => globalThis.shadowPhotoVideoStatus().ready), true);
  await page.evaluate(() => globalThis.testPhotoStream.getTracks().forEach((track) => track.stop()));
  const failed = await untilStatus(started.id, "FAILED");
  assert.equal(failed.reason, "MEDIA_UNCONFIRMED");
  await until(() => started.room.people === 0 && browsers.size === 0, "the browser is closed");
});

test("enters by opening the room and stays while its name tile is not drawn", async () => {
  const started = await startCall();
  assert.deepEqual([started.call.status, started.room.joins, started.room.people], ["IN_PROGRESS", 1, 1]);
  started.room.name = "";
  await delay(5000);
  assert.equal((await find(started.id)).status, "IN_PROGRESS");
  await leave(started);
  assert.equal((await find(started.id)).reason, "USER_LEFT");
});

test("stays while Bridge fades its controls during a screen share", async () => {
  const started = await startCall();
  started.room.isFaded = true;
  // Longer than `unclearStateMs`, after which the connection would count as lost.
  await delay(14_000);
  const call = await find(started.id);
  assert.deepEqual([call.status, call.reconnectAttempts, call.connections.length, started.room.joins], ["IN_PROGRESS", 0, 1, 1]);
  // A switched-on microphone is still noticed.
  started.room.microphone = "on";
  assert.equal((await untilStatus(started.id, "FAILED")).reason, "MEDIA_UNCONFIRMED");
  await until(() => started.room.people === 0 && browsers.size === 0, "the room is empty");
});

test("leaves at once when its name does not say Agent", async () => {
  for (const name of ["Test User", "Agentha User", ""]) {
    const { call, room } = await startCall({ name });
    assert.deepEqual([call.status, call.reason], ["FAILED", "ASSISTANT_NOT_SHOWN"], name);
    await until(() => room.people === 0 && browsers.size === 0, "the room is empty");
  }
});

test("leaves when the name loses the word Agent or the microphone is switched on", async () => {
  for (const [change, reason] of [[{ name: "Test User" }, "ASSISTANT_NOT_SHOWN"], [{ microphone: "on" }, "MEDIA_UNCONFIRMED"]]) {
    const { id, room } = await startCall();
    Object.assign(room, change);
    assert.equal((await untilStatus(id, "FAILED")).reason, reason);
    await until(() => room.people === 0, "the room is empty");
  }
});

test("does not stay when the microphone cannot be switched off", async () => {
  const { call, room } = await startCall({ microphone: "on" });
  assert.deepEqual([call.status, call.reason], ["FAILED", "MEDIA_UNCONFIRMED"]);
  await until(() => room.people === 0 && browsers.size === 0, "the room is empty");
});

test("does not count as joined until the Bridge server confirms it", async () => {
  const { call } = await startCall({ isUnconfirmed: true });
  assert.deepEqual([call.status, call.reason, call.joinedAt], ["FAILED", "ROOM_UNCONFIRMED", null]);
  await until(() => browsers.size === 0, "the browser is closed");
});

test("offers only a silent artificial microphone and never a camera", async (t) => {
  const { browser, page } = await openBrowser("https://bridge.example.com", { silentMicrophone: true });
  t.after(() => browser.close());
  await page.goto("https://bridge.example.com/");
  const result = await page.evaluate(async () => {
    const ask = (constraints) => navigator.mediaDevices.getUserMedia(constraints);
    const stream = await ask({ audio: true });
    const context = new globalThis.AudioContext();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(analyser);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    const refused = (constraints) => ask(constraints).then(() => "open", (error) => error.name);
    return {
      tracks: stream.getTracks().map((track) => track.kind), isSilent: samples.every((value) => value === 0),
      camera: await refused({ video: true }), both: await refused({ audio: true, video: true }),
    };
  });
  assert.deepEqual(result, { tracks: ["audio"], isSilent: true, camera: "NotAllowedError", both: "NotAllowedError" });
});

test("asks once for a private room and is admitted by the host", async () => {
  const started = await startCall({ isPrivate: true, afterJoin: "waiting" });
  assert.deepEqual([started.call.status, started.room.joins], ["WAITING_FOR_HOST", 1]);
  started.room.state = "joined";
  await untilStatus(started.id, "IN_PROGRESS");
  await leave(started);
});

test("never returns after Bridge sent it away from the room", async () => {
  const { id, room } = await startCall();
  room.state = "removed";
  const call = await untilStatus(id, "FAILED");
  assert.deepEqual([call.reason, call.nextRetryAt, room.joins], ["REMOVED_BY_HOST", null, 1]);
  await until(() => browsers.size === 0, "the browser is closed");
});
