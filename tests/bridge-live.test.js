import "./live-env.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { openBrowser } from "../src/config/browser.js";
import { bridge } from "../src/services/bridge.service.js";
import { isAgentToken } from "../src/services/bridge-page.service.js";
import { runStep } from "../src/services/call-execution.service.js";
import * as clockService from "../src/services/clock.service.js";
import { checkDatabaseMode } from "../src/services/deployment.service.js";
import { recoverLostSessions } from "../src/services/maintenance.service.js";
import { browsers, openFakeRoom, AGENT_TOKEN, token, site } from "./fake-bridge.js";
import { createUser, prisma, stop } from "./helpers.js";

// Runs the real browser code of the live mode against a stand-in website.
// It proves how Shadow behaves, not how the real Bridge behaves (see scripts/check-live.js).

after(stop);

const MINUTE = 60_000;
const find = (id) => prisma.call.findUnique({ where: { id }, include: { connections: { orderBy: { connectedAt: "asc" } } } });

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

async function createLiveUser() {
  const user = await createUser({ connected: false });
  await clockService.set(user.id, new Date());
  await prisma.simulationState.update({ where: { userId: user.id }, data: { clockOffsetMs: 0n } });
  await user.api("PUT", "/bridge/connection", { agentToken: AGENT_TOKEN });
  return user;
}

// A call whose start time has just come.
async function startCall(input) {
  const code = `room-${randomUUID().slice(0, 8)}`;
  const room = openFakeRoom(code, input);
  const user = await createLiveUser();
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

test("rollout permits a missing claim only, never an explicit personal or expired token", () => {
  const legacy = token({ sub: "pending-claim" });
  assert.equal(isAgentToken(legacy), false);
  assert.equal(isAgentToken(legacy, false), true);
  for (const value of [token({ agent: false }), token({ agent: "true" }), token({ exp: 1 }), token({ nbf: 4102444800 }), "invalid"]) {
    assert.equal(isAgentToken(value, false), false);
  }
});

test("only accepts a dedicated agent token confirmed by the Bridge page", async () => {
  const user = await createUser({ connected: false });
  const check = (agentToken, status) => user.api("POST", "/bridge/connection/test", { agentToken }, status);
  const sample = { identifier: "EMP1001", password: "bridge-demo" };
  await user.api("PUT", "/bridge/connection", sample, 400);
  assert.deepEqual(await check(AGENT_TOKEN), { verified: true });
  for (const rejected of ["bridge-agent-demo", token({ agent: false }), token({ agent: "true" }),
    token({ agent: true, exp: 1 }), token({ agent: true, sub: "revoked" })]) {
    assert.equal((await check(rejected, 422)).code, "BRIDGE_INVALID_CREDENTIALS");
  }
  site.hasStatus = false;
  try {
    assert.equal((await check(AGENT_TOKEN, 503)).code, "BRIDGE_NOT_READY");
  } finally {
    site.hasStatus = true;
  }
  assert.equal(browsers.size, 0);
});

test("checks the saved token, and a temporary problem leaves the connection as it is", async () => {
  const user = await createUser({ connected: false });
  await user.api("PUT", "/bridge/connection", { agentToken: AGENT_TOKEN });
  assert.equal((await user.api("POST", "/bridge/connection/check")).status, "CONNECTED");
  site.hasStatus = false;
  try {
    assert.equal((await user.api("POST", "/bridge/connection/check", undefined, 503)).code, "BRIDGE_NOT_READY");
  } finally {
    site.hasStatus = true;
  }
  assert.equal((await user.api("GET", "/bridge/connection")).status, "CONNECTED");
  assert.equal(browsers.size, 0);
});

test("joins as an assistant and leaves when the user says so", async () => {
  const started = await startCall();
  assert.equal(started.call.status, "IN_PROGRESS");
  assert.equal(started.room.people, 1);
  assert.ok(started.call.joinedAt >= started.call.startAt);
  // A repeated job changes nothing.
  await runStep({ callId: started.id, type: "START" }, new Date());
  assert.equal(started.room.joins, 1);
  assert.equal(site.unexpectedUrls, 0);
  await leave(started);
  const call = await find(started.id);
  assert.deepEqual([call.status, call.reason], ["COMPLETED", "USER_LEFT"]);
});

test("does not enter when Bridge would not show an assistant or the media is not off", async () => {
  for (const [input, reason] of [
    [{ shownAs: "member" }, "ASSISTANT_NOT_SHOWN"],
    [{ identifier: "OTHER" }, "ASSISTANT_NOT_SHOWN"],
    [{ microphone: "on" }, "MEDIA_UNCONFIRMED"],
    [{ camera: "" }, "MEDIA_UNCONFIRMED"],
    [{ state: "not-found" }, "INVALID_LINK"],
  ]) {
    const { call, room } = await startCall(input);
    assert.deepEqual([call.status, call.reason, room.joins], ["FAILED", reason, 0]);
    assert.equal(call.connections.length, 0);
  }
  await until(() => browsers.size === 0, "all browsers are closed");
});

test("leaves at once when the assistant label disappears during the call", async () => {
  const { id, room } = await startCall();
  room.shownAs = "member";
  const call = await untilStatus(id, "FAILED");
  assert.equal(call.reason, "ASSISTANT_NOT_SHOWN");
  assert.equal(room.people, 0);
  assert.equal(browsers.size, 0);
});

test("waits for the host, is admitted, and stops when the host ends", async () => {
  const { id, room, call } = await startCall({ afterJoin: "waiting" });
  assert.deepEqual([call.status, call.joinedAt], ["WAITING_FOR_HOST", null]);
  room.state = "joined";
  await untilStatus(id, "IN_PROGRESS");
  room.state = "ended";
  assert.equal((await untilStatus(id, "COMPLETED")).reason, "HOST_ENDED");
  await until(() => browsers.size === 0, "the browser is closed");
});

test("never returns after being denied or removed", async () => {
  const waiting = await startCall({ afterJoin: "waiting" });
  waiting.room.state = "denied";
  assert.equal((await untilStatus(waiting.id, "FAILED")).reason, "ADMISSION_DENIED");

  const admitted = await startCall();
  admitted.room.state = "removed";
  const call = await untilStatus(admitted.id, "FAILED");
  assert.deepEqual([call.reason, call.nextRetryAt, admitted.room.joins], ["REMOVED_BY_HOST", null, 1]);
});

test("returns after a lost connection without a second participant and without counting the gap", async () => {
  const started = await startCall();
  const { id, room } = started;
  const lostAt = new Date();
  room.state = "reconnecting";
  const lost = await untilStatus(id, "RECONNECTING");
  assert.equal(browsers.size, 0);
  assert.ok(lost.connections[0].disconnectedAt - lostAt < 5000, "the gap starts when the connection was lost");

  Object.assign(room, { state: "ready", people: 0 });
  await runStep({ callId: id, type: "RETRY" }, lost.nextRetryAt);
  const back = await find(id);
  assert.deepEqual([back.status, back.connections.length, room.joins, room.people], ["IN_PROGRESS", 2, 2, 1]);
  await leave(started);
});

test("leaves at the planned end", async () => {
  const { id, room } = await startCall();
  const endAt = new Date();
  await prisma.call.update({ where: { id }, data: { endAt } });
  await runStep({ callId: id, type: "END" }, new Date());
  const call = await find(id);
  assert.deepEqual([call.status, call.reason, call.leftAt], ["COMPLETED", "SCHEDULED_END", endAt]);
  await until(() => room.people === 0 && browsers.size === 0, "the room is empty");
});

test("does not hold more calls than allowed", async () => {
  const running = [await startCall(), await startCall()];
  const third = await startCall();
  assert.deepEqual([third.call.status, third.room.joins], ["RECONNECTING", 0]);
  await third.user.api("POST", `/calls/${third.id}/leave`);
  for (const { user, id } of running) await user.api("POST", `/calls/${id}/leave`);
  await until(() => browsers.size === 0, "all browsers are closed");
});

test("takes over a call whose worker disappeared", async () => {
  const { id, user, room } = await startCall();
  // Another worker held the call and stopped two minutes ago.
  await user.api("POST", `/calls/${id}/leave`);
  await until(() => browsers.size === 0, "the browser is closed");
  const seenAt = new Date(Date.now() - 2 * MINUTE);
  await prisma.call.update({ where: { id }, data: { status: "IN_PROGRESS", reason: null, sessionSeenAt: seenAt } });
  await prisma.callConnection.updateMany({
    where: { callId: id },
    data: { connectedAt: new Date(seenAt.getTime() - MINUTE), disconnectedAt: null },
  });
  await recoverLostSessions();
  const call = await find(id);
  assert.equal(call.status, "RECONNECTING");
  assert.deepEqual(call.connections[0].disconnectedAt, seenAt);
  assert.equal(room.people, 0);
  await user.api("POST", `/calls/${id}/leave`);
});

test("keeps the browser on approved addresses with both media preferences off", async (t) => {
  const { browser, page } = await openBrowser("https://bridge.example.com", { agentToken: AGENT_TOKEN });
  t.after(() => browser.close());
  await page.goto("https://bridge.example.com/");
  assert.deepEqual(await page.evaluate(() => Object.keys(globalThis.localStorage).sort()), ["authToken", "micEnabled", "videoEnabled"]);
  assert.deepEqual(await page.evaluate(() => globalThis.initialMedia), ["false", "false"]);
  await page.evaluate(() => {
    globalThis.localStorage.setItem("micEnabled", "true");
    globalThis.localStorage.removeItem("videoEnabled");
  });
  await page.waitForFunction(() =>
    globalThis.localStorage.getItem("micEnabled") === "false" && globalThis.localStorage.getItem("videoEnabled") === "false");
  assert.ok(await page.evaluate((value) => globalThis.localStorage.getItem("authToken") === value, AGENT_TOKEN));
  await assert.rejects(page.goto("https://elsewhere.example.com/"));
  assert.equal(site.foreignRequests, 0);
  const clean = await openBrowser("https://bridge.example.com");
  t.after(() => clean.browser.close());
  await clean.page.goto("https://bridge.example.com/");
  assert.equal(await clean.page.evaluate(() => globalThis.localStorage.getItem("authToken")), null);
  for (const [name, constraints] of [["microphone", { audio: true }], ["camera", { video: true }]]) {
    const result = await clean.page.evaluate(async ({ name, constraints }) => {
      const permission = (await navigator.permissions.query({ name })).state;
      const outcome = await navigator.mediaDevices.getUserMedia(constraints).then((stream) => {
        stream.getTracks().forEach((track) => track.stop());
        return "open";
      }, (error) => error.name);
      return { permission, outcome };
    }, { name, constraints });
    assert.equal(result.permission, "denied", `${name} permission must stay denied`);
    // Headless Linux runners may report a missing device before checking permission.
    assert.ok(["NotAllowedError", "NotFoundError"].includes(result.outcome),
      `${name} must not open; received ${result.outcome}`);
  }
});

test("the browser preview can open the account and room without clicking Join", async (t) => {
  const origin = "https://bridge.example.com";
  const room = openFakeRoom("preview");
  const { browser, page } = await openBrowser(origin, { agentToken: AGENT_TOKEN, allowPreviewTab: true });
  t.after(() => browser.close());
  await page.goto(origin);
  await page.locator(".agent").waitFor();
  const preview = await page.context().newPage();
  await preview.goto(origin + "/room?roomId=preview");
  await preview.locator(".join").waitFor();
  assert.deepEqual(await preview.evaluate(() => globalThis.initialMedia), ["false", "false"]);
  assert.equal(room.joins, 0);
});

test("switches the simulation off and keeps its database apart", async () => {
  const user = await createLiveUser();
  const config = await user.api("GET", "/bridge/config");
  assert.deepEqual([config.mode, config.isSimulation, config.testPasswords, config.testAgentToken], ["LIVE", false, null, null]);
  assert.deepEqual([config.executionEnabled, config.browserConfigured, config.agentClaimRequired], [true, true, true]);
  assert.equal(config.capabilities.summary.available, false);
  assert.equal((await user.api("POST", "/simulation/reset", { withDemoData: false }, 404)).code, "SIMULATION_OFF");
  await assert.rejects(checkDatabaseMode(), /holds simulation data/);
});

// Must be the last test: afterwards this process joins no more calls.
test("leaves the rooms when the worker stops, so the next worker can return", async () => {
  const { id, room } = await startCall();
  await bridge.shutdown();
  const call = await find(id);
  assert.deepEqual([call.status, room.people, browsers.size], ["RECONNECTING", 0, 0]);
  assert.ok(call.nextRetryAt > new Date());
});
