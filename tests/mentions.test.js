import "./live-env.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, mock, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import sherpa from "sherpa-onnx-node";
import { mailer } from "../src/config/mailer.js";
import { runStep } from "../src/services/call-execution.service.js";
import { sendEmail } from "../src/services/mention-email.service.js";
import { createSpotter, isAvailable, SAMPLE_RATE } from "../src/services/name-spotter.service.js";
import { soundsLike } from "../src/utils/name-sounds.js";
import { splitIntoPieces } from "../src/utils/word-pieces.js";
import { AGENT_TOKEN, browsers, openFakeRoom } from "./fake-bridge.js";
import { createUser, prisma, stop } from "./helpers.js";

// The recordings are synthetic voices. "priyanshu" says: I think Priyanshu can take this task.
// "other-names" says: Priyanka, could you share the design with Himanshu and Divyanshu?

after(stop);

const skip = isAvailable() ? false : "Install the speech model: npm run mentions:install";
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

async function countMentions(name, recording) {
  let count = 0;
  const spotter = await createSpotter([name], () => { count += 1; });
  const { samples } = sherpa.readWave(`tests/sounds/${recording}.wav`, false);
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
  assert.equal(await createSpotter([], () => {}), null);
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

async function joinCall(mentionNames, speech) {
  const code = `room-${randomUUID().slice(0, 8)}`;
  const room = openFakeRoom(code, { speech });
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
  assert.equal((await prisma.call.findUnique({ where: { id } })).status, "IN_PROGRESS");
  return { id, room, user };
}

const leave = async ({ user, id, room }) => {
  await user.api("POST", `/calls/${id}/leave`);
  await until(() => room.people === 0 && browsers.size === 0, "the browser is closed");
};
const mentions = async (user) => (await user.notifications()).filter(({ type }) => type === "NAME_MENTIONED");

test("somebody says the name in a live call: one alert, and the call goes on", { skip }, async () => {
  const started = await joinCall(["Priyanshu"], "priyanshu.wav");
  const [alert] = await until(async () => {
    const found = await mentions(started.user);
    return found.length > 0 && found;
  }, "the alert");
  assert.deepEqual([alert.action, alert.callId], ["JOIN_CALL", started.id]);
  assert.ok(!JSON.stringify(alert).includes("bridge.example.com"));
  assert.equal((await prisma.call.findUnique({ where: { id: started.id } })).status, "IN_PROGRESS");
  assert.equal((await mentions(started.user)).length, 1);

  const send = mock.method(mailer, "sendMail", async () => {});
  try {
    await sendEmail(started.id);
    const [email] = send.mock.calls[0].arguments;
    assert.equal(email.to, started.user.email);
    assert.match(email.text, new RegExp(`/calls/${started.id}`));
    assert.ok(!JSON.stringify(email).includes("bridge.example.com"));

    await started.user.api("PATCH", "/users/me", { mentionEmail: false });
    await sendEmail(started.id);
    await started.user.api("PATCH", "/users/me", { mentionEmail: true });
    await leave(started);
    // Too late: the call is over.
    await sendEmail(started.id);
    assert.equal(send.mock.callCount(), 1);
  } finally {
    send.mock.restore();
  }
});

test("without names Shadow does not listen", { skip }, async () => {
  const started = await joinCall([], "priyanshu.wav");
  await delay(7000);
  assert.deepEqual(await mentions(started.user), []);
  const [browser] = browsers;
  const [page] = browser.contexts()[0].pages();
  assert.equal(await page.evaluate(() => typeof globalThis.shadowHear), "undefined");
  await leave(started);
});
