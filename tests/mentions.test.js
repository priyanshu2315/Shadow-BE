import "./live-env.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, mock, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import sherpa from "sherpa-onnx-node";
import { mailer } from "../src/config/mailer.js";
import { runStep } from "../src/services/call-execution.service.js";
import { sendMention, sendResult } from "../src/services/call-email.service.js";
import { closeAttempt, closeByUser, closeUnheld } from "../src/services/call-outcome.service.js";
import { describeMatch } from "../src/services/call-view.service.js";
import { changePassword } from "../src/repositories/user.repository.js";
import { createSpotter, isAvailable, SAMPLE_RATE, toKeywords } from "../src/services/name-spotter.service.js";
import { isAvailable as canWriteText } from "../src/services/transcriber.service.js";
import { soundsLike } from "../src/utils/name-sounds.js";
import { createLinkToken, hashToken } from "../src/utils/token.js";
import { splitIntoPieces } from "../src/utils/word-pieces.js";
import { AGENT_TOKEN, browsers, openFakeRoom } from "./fake-bridge.js";
import { createUser, prisma, request, stop } from "./helpers.js";

// The recordings are synthetic voices. "priyanshu" says: I think Priyanshu can take this task.
// "other-names" says: Priyanka, could you share the design with Himanshu and Divyanshu?

after(stop);

const skip = isAvailable() ? false : "Install the speech model: npm run models:install";
const MINUTE = 60_000;

async function until(check, what, ms = 25_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error(`Did not happen: ${what}`);
}

async function countMentions(name, recording, volume = 1) {
  let count = 0;
  const spotter = await createSpotter([name], () => { count += 1; });
  const samples = sherpa.readWave(`tests/sounds/${recording}.wav`, false).samples.map((sample) => sample * volume);
  // In small blocks, as they arrive from a call.
  for (let at = 0; at < samples.length; at += 8192) spotter.hear(samples.slice(at, at + 8192));
  spotter.hear(new Float32Array(SAMPLE_RATE));
  return count;
}

test("a name is also listened for in the spellings an English ear would choose", () => {
  const spellings = soundsLike("Priyanshu");
  assert.equal(spellings[0], "PRIYANSHU");
  for (const heard of ["PRIAN CHEW", "PREYON SHOW"]) assert.ok(spellings.includes(heard), heard);
  assert.equal(soundsLike("  José-María ")[0], "JOSE MARIA");
  assert.deepEqual(soundsLike("प्रियांशु"), []);
});

test("a word is split at the best total score", () => {
  const scores = new Map([["▁", -5], ["A", -3], ["B", -3], ["▁A", -2], ["AB", -9]]);
  assert.deepEqual(splitIntoPieces("AB", scores), ["▁A", "B"]);
  assert.equal(splitIntoPieces("AX", scores), null);
});

test("hears the name, but not similar names", { skip }, async () => {
  assert.equal(await countMentions("Priyanshu", "priyanshu"), 1);
  assert.equal(await countMentions("Priyanshu", "other-names"), 0);
  // A quiet voice
  assert.equal(await countMentions("Priyanshu", "priyanshu", 0.02), 1);
  assert.equal(await countMentions("Priyanshu", "other-names", 0.02), 0);
  assert.equal(await createSpotter([], () => {}), null);
});

test("tells which name matched and how it was heard", { skip }, async () => {
  const listed = toKeywords(["Priyanshu", "Preyanshu", "Free young shoe"]);
  const ownerOf = (spelling) => listed.find(({ heardAs }) => heardAs === spelling)?.name;
  // "Priyanshu" can also sound like this, but the user wrote it as a name of its own.
  assert.equal(ownerOf("PREYANSHU"), "Preyanshu");
  assert.equal(ownerOf("PRIAN CHEW"), "Priyanshu");
  assert.equal(new Set(listed.map(({ heardAs }) => heardAs)).size, listed.length);

  const matches = [];
  const spotter = await createSpotter(["Himanshi", "Priyanshu"], (match) => matches.push(match));
  spotter.hear(sherpa.readWave("tests/sounds/priyanshu.wav", false).samples);
  spotter.hear(new Float32Array(SAMPLE_RATE));
  assert.equal(matches.length, 1);
  assert.equal(matches[0].name, "Priyanshu");
  assert.ok(soundsLike("Priyanshu").includes(matches[0].heardAs));

  assert.equal(describeMatch({ name: "Priyanshu", heardAs: "PRIYANSHU" }), "Matched “Priyanshu”.");
  assert.equal(describeMatch({ name: "Priyanshu", heardAs: "PRIAN CHEW" }), "Matched “Priyanshu”, heard as “prian chew”.");
});

test("names are saved for the user and unsuitable ones are refused", async () => {
  const user = await createUser({ connected: false });
  assert.deepEqual((await user.api("GET", "/users/me")).mentionNames, []);
  const names = ["Priyanshu", "Preeyanshoo"];
  assert.deepEqual((await user.api("PATCH", "/users/me", { mentionNames: names })).mentionNames, names);
  for (const wrong of [["Al"], ["प्रियांशु"], ["a@b.com"], Array(6).fill("Priyanshu")]) {
    await user.api("PATCH", "/users/me", { mentionNames: wrong }, 400);
  }
  assert.deepEqual((await user.api("PATCH", "/users/me", { mentionNames: [] })).mentionNames, []);
});

async function joinCall(mentionNames, speech, settings) {
  const code = `room-${randomUUID().slice(0, 8)}`;
  const room = openFakeRoom(code, { speech });
  const user = await createUser({ connected: false });
  await prisma.simulationState.update({ where: { userId: user.id }, data: { clockOffsetMs: 0n } });
  await user.api("PATCH", "/users/me", { mentionNames });
  await user.api("PUT", "/bridge/connection", { agentToken: AGENT_TOKEN });
  const tomorrow = new Date(Date.now() + 36 * 60 * MINUTE).toISOString().slice(0, 10);
  const schedule = await user.create({ startDate: tomorrow, meetingUrl: `https://bridge.example.com/room?roomId=${code}`, ...settings });
  const { id } = schedule.nextCall;
  const now = new Date();
  await prisma.call.update({ where: { id }, data: { startAt: now, endAt: new Date(now.getTime() + 30 * MINUTE) } });
  await runStep({ callId: id, type: "START" }, now);
  assert.equal((await prisma.call.findUnique({ where: { id } })).status, "IN_PROGRESS");
  return { id, room, user };
}

const leave = async ({ user, id, room }) => {
  await user.api("POST", `/calls/${id}/leave`);
  await until(() => room.people === 0 && browsers.size === 0, "the browser is closed");
};
const mentions = async (user) => (await user.notifications()).filter(({ type }) => type === "NAME_MENTIONED");

const callOf = (id) => prisma.call.findUnique({ where: { id } });

test("every mention: Shadow leaves, tells the user and joins again after the chosen time", { skip }, async () => {
  const started = await joinCall(["Priyanshu"], "priyanshu.wav", { rejoinAfterSeconds: 95 });
  const { id, room, user } = started;
  const send = mock.method(mailer, "sendMail", async () => {});
  try {
    for (const round of [1, 2, 3]) {
      const away = await until(async () => {
        const call = await callOf(id);
        return call.status === "RECONNECTING" && call;
      }, `Shadow leaves, round ${round}`);
      assert.equal(away.reason, "NAME_MENTIONED");
      await until(() => room.people === 0 && browsers.size === 0, "the room is empty");
      const connections = await prisma.callConnection.findMany({ where: { callId: id }, orderBy: { connectedAt: "asc" } });
      assert.equal(connections.length, round);
      assert.equal(away.nextRetryAt - connections.at(-1).disconnectedAt, 95_000);

      const alerts = await mentions(user);
      assert.equal(alerts.length, round);
      assert.deepEqual([alerts[0].action, alerts[0].callId], ["JOIN_CALL", id]);
      assert.match(alerts[0].body, /^Matched “Priyanshu”/);
      assert.ok(!JSON.stringify(alerts).includes("bridge.example.com"));
      const view = await user.api("GET", `/calls/${id}`);
      assert.equal(Date.parse(view.rejoinAt), away.nextRetryAt.getTime());
      assert.equal(view.mentions.length, round);
      const { name, heardAs, heardAt } = view.mentions.at(-1);
      assert.equal(name, "Priyanshu");
      assert.ok(heardAs);
      assert.equal(Date.parse(heardAt), connections.at(-1).disconnectedAt.getTime());
      assert.ok(view.allowedActions.includes("LEAVE"));

      await sendMention({ callId: id, rejoinAt: view.rejoinAt });
      assert.equal(send.mock.callCount(), round);
      if (round === 3) break;
      // Too early: nothing happens.
      await runStep({ callId: id, type: "RETRY" }, new Date(away.nextRetryAt - 1000));
      assert.equal((await callOf(id)).status, "RECONNECTING");
      await runStep({ callId: id, type: "RETRY" }, away.nextRetryAt);
      const back = await callOf(id);
      // It may have heard the name again already.
      assert.equal(back.retryCount, 0);
      assert.equal(back.reconnectAttempts, 0);
    }
    const [email] = send.mock.calls[0].arguments;
    assert.equal(email.to, user.email);
    assert.match(email.text, /Matched “Priyanshu”/);
    const [, path, token] = email.text.match(/localhost:5173(\/calls\/[^#]+)#signin=([0-9a-f]{64})\n/);
    assert.equal(path, `/calls/${id}`);
    // The link opens this account, more than once.
    for (const _ of [1, 2]) {
      const session = await request("POST", "/auth/email-link", { body: { token } });
      assert.equal(session.user.id, user.id);
      assert.equal((await request("GET", `/calls/${id}`, { token: session.token })).id, id);
    }
    assert.match(email.text, new RegExp(`joins again at .+/calls/${id}`, "s"));
    assert.ok(!JSON.stringify(email).includes("bridge.example.com"));

    await user.api("PATCH", "/users/me", { mentionEmail: false });
    await sendMention({ callId: id, rejoinAt: null });
    await user.api("PATCH", "/users/me", { mentionEmail: true });
    // "Leave now" while Shadow is away: it does not come back, and this ending sends no email.
    const { nextRetryAt } = await callOf(id);
    await user.api("POST", `/calls/${id}/leave`);
    await runStep({ callId: id, type: "RETRY" }, nextRetryAt);
    assert.deepEqual([(await callOf(id)).status, browsers.size], ["COMPLETED", 0]);
    await sendMention({ callId: id, rejoinAt: null });
    assert.equal(send.mock.callCount(), 3);
  } finally {
    send.mock.restore();
  }
});

test("the call ends while Shadow is away: completed, never joined again, and one email", { skip }, async () => {
  const { id, room, user } = await joinCall(["Priyanshu"], "priyanshu.wav", { rejoinAfterSeconds: 7200 });
  const away = await until(async () => {
    const call = await callOf(id);
    return call.status === "RECONNECTING" && call;
  }, "Shadow leaves");
  assert.equal((await user.api("GET", `/calls/${id}`)).rejoinAt, null);
  assert.match((await mentions(user))[0].body, /ends before/);
  await until(() => room.people === 0 && browsers.size === 0, "the room is empty");
  await runStep({ callId: id, type: "RETRY" }, away.nextRetryAt);
  assert.equal((await callOf(id)).status, "RECONNECTING");
  await runStep({ callId: id, type: "END" }, away.endAt);
  const over = await callOf(id);
  assert.deepEqual([over.status, over.reason], ["COMPLETED", "SCHEDULED_END"]);
  assert.ok(over.leftAt < away.endAt);

  const send = mock.method(mailer, "sendMail", async () => {});
  try {
    await sendResult({ callId: id });
    const [email] = send.mock.calls[0].arguments;
    assert.equal(email.to, user.email);
    assert.match(email.subject, /^Call over/);
    assert.match(email.text, /Reached the scheduled end.+joined at .+left at .+connected for/s);
    assert.ok(!JSON.stringify(email).includes("bridge.example.com"));
  } finally {
    send.mock.restore();
  }
});

test("the end of a call is emailed as the switches of the schedule say", async () => {
  const user = await createUser({ connected: false });
  const queued = [];
  const changes = { call() {}, schedule() {}, summarize() {}, notify: async () => {}, emailResult: (id) => queued.push(id) };
  await user.api("PUT", "/bridge/connection", { agentToken: AGENT_TOKEN });
  const close = async (settings, result, close = closeAttempt) => {
    const { nextCall } = await user.create({ startDate: `2027-02-${10 + (day += 1)}`, meetingUrl: "https://bridge.example.com/room?roomId=abc", ...settings });
    const call = await prisma.call.findUnique({ where: { id: nextCall.id }, include: { schedule: true } });
    await close(call, { now: new Date(), ...result }, changes);
    return queued.splice(0).length;
  };
  let day = 0;
  const on = { notifyOnCompletion: true, notifyOnFailure: true };
  const off = { notifyOnCompletion: false, notifyOnFailure: false };
  const done = { status: "COMPLETED", reason: "HOST_ENDED" };
  const failed = { status: "FAILED", reason: "CONNECTION_LOST" };
  const skipped = { status: "SKIPPED", reason: "START_MISSED" };
  assert.deepEqual([await close(on, done), await close(on, failed), await close(on, skipped, closeUnheld)], [1, 1, 1]);
  assert.deepEqual([await close(off, done), await close(off, failed), await close(off, skipped, closeUnheld)], [0, 0, 0]);
  // Only the user can fix these, so they are always reported.
  assert.equal(await close(off, { status: "FAILED", reason: "LOGIN_EXPIRED" }), 1);
  assert.equal(await close(on, { reason: "USER_LEFT" }, closeByUser), 0);
});

test("the time until Shadow joins again is saved with the schedule", async () => {
  const user = await createUser({ connected: false });
  await user.api("PUT", "/bridge/connection", { agentToken: AGENT_TOKEN });
  const input = { startDate: "2027-03-01", meetingUrl: "https://bridge.example.com/room?roomId=abc" };
  for (const wrong of [0, 9, 7201, 30.5, "60"]) await user.create({ ...input, rejoinAfterSeconds: wrong }, 400);
  const schedule = await user.create(input);
  assert.equal(schedule.rejoinAfterSeconds, 120);
  const changed = await user.api("PATCH", `/schedules/${schedule.id}`, { rejoinAfterSeconds: 75 });
  assert.equal(changed.rejoinAfterSeconds, 75);
  assert.equal((await user.api("GET", `/schedules/${schedule.id}/duplicate`)).rejoinAfterSeconds, 75);
});

test("without names Shadow never leaves, and hears the call only to write its text", { skip }, async () => {
  const started = await joinCall([], "priyanshu.wav");
  await delay(7000);
  assert.deepEqual(await mentions(started.user), []);
  const [browser] = browsers;
  const [page] = browser.contexts()[0].pages();
  const type = await page.evaluate(() => typeof globalThis.shadowHear);
  await leave(started);
  assert.equal(type, canWriteText() ? "function" : "undefined");
});

test("a sign-in link stops working when it expires, the password changes or the account is unknown", async () => {
  const user = await createUser({ connected: false });
  const add = async (expiresAt) => {
    const token = createLinkToken();
    await prisma.authToken.create({ data: { userId: user.id, type: "EMAIL_LINK", tokenHash: hashToken(token), expiresAt } });
    return token;
  };
  const open = (token, status) => request("POST", "/auth/email-link", { body: { token }, status });
  const valid = await add(new Date(Date.now() + MINUTE));
  const { expiresAt } = await open(valid);
  assert.ok(Date.parse(expiresAt) <= Date.now() + 24 * 60 * MINUTE);
  assert.equal((await open(await add(new Date(Date.now() - 1)), 400)).code, "INVALID_TOKEN");
  assert.equal((await open(createLinkToken(), 400)).code, "INVALID_TOKEN");
  // A link of another kind signs nobody in.
  await prisma.authToken.updateMany({ where: { tokenHash: hashToken(valid) }, data: { type: "VERIFY_EMAIL" } });
  await open(valid, 400);
  await prisma.authToken.updateMany({ where: { tokenHash: hashToken(valid) }, data: { type: "EMAIL_LINK" } });

  await changePassword(user.id, "unused hash", new Date());
  await open(valid, 400);
});
