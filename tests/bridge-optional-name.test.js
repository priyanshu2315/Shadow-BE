import "./optional-name-env.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { runStep } from "../src/services/call-execution.service.js";
import * as clockService from "../src/services/clock.service.js";
import { browsers, openFakeRoom, rooms, AGENT_TOKEN } from "./fake-bridge.js";
import { createUser, prisma, stop } from "./helpers.js";

// BRIDGE_REQUIRE_AGENT_NAME=false: the operator accepts a room in which Bridge shows no agent name.
// Everything else must still be confirmed.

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

async function startCall(input) {
  const { code = `room-${randomUUID().slice(0, 8)}` } = input;
  const room = openFakeRoom(code, { direct: true, ...input });
  const user = await createUser({ connected: false });
  await clockService.set(user.id, new Date());
  await prisma.simulationState.update({ where: { userId: user.id }, data: { clockOffsetMs: 0n } });
  await user.api("PUT", "/bridge/connection", { agentToken: AGENT_TOKEN });
  const tomorrow = new Date(Date.now() + 36 * 60 * MINUTE).toISOString().slice(0, 10);
  const schedule = await user.create({ startDate: tomorrow, meetingUrl: `https://bridge.example.com/room?roomId=${code}` });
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

test("stays without an agent name, also while the media controls are not drawn", async () => {
  const code = `room-${randomUUID().slice(0, 8)}`;
  const starting = startCall({ code, name: "Test User", microphone: "unknown" });
  const room = await until(() => rooms.get(code)?.people === 1 && rooms.get(code), "the room is entered");
  await delay(1500);
  room.microphone = "off";
  const started = await starting;
  assert.equal(started.call.status, "IN_PROGRESS");
  room.microphone = "unknown";
  await delay(5000);
  room.microphone = "off";
  assert.equal((await find(started.id)).status, "IN_PROGRESS");
  await leave(started);
});

test("still leaves when the microphone is switched on", async () => {
  const { id, room } = await startCall({ name: "Test User" });
  room.microphone = "on";
  assert.equal((await untilStatus(id, "FAILED")).reason, "MEDIA_UNCONFIRMED");
  await until(() => room.people === 0 && browsers.size === 0, "the room is empty");
});
