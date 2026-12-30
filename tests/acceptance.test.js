import assert from "node:assert/strict";
import { after, test } from "node:test";
import { runStep } from "../src/services/call-execution.service.js";
import * as summaryService from "../src/services/summary.service.js";
import { createUser, ist, link, prisma, request, scheduleInput, standup, stop, townHall } from "./helpers.js";

// The scenarios A01 to A18 from docs/PRODUCT.md, section 13.

after(stop);

const dates = (calls) => calls.map((call) => call.localDate);
const results = (calls) => calls.map((call) => `${call.localDate} ${call.status} ${call.reason ?? "-"}`);

test("A01 wrong Bridge credentials are explained, correct ones connect, the password never returns", async () => {
  const user = await createUser({ connected: false });
  assert.equal((await user.api("GET", "/bridge/connection")).status, "NOT_CONNECTED");
  const wrong = { identifier: "EMP1001", password: "wrong" };
  assert.equal((await user.api("POST", "/bridge/connection/test", wrong, 422)).code, "BRIDGE_INVALID_CREDENTIALS");
  assert.equal((await user.api("PUT", "/bridge/connection", wrong, 422)).code, "BRIDGE_INVALID_CREDENTIALS");
  assert.equal((await user.api("PUT", "/bridge/connection", { ...wrong, password: "bridge-mfa" }, 422)).code, "BRIDGE_VERIFICATION_REQUIRED");
  assert.equal((await user.api("PUT", "/bridge/connection", { ...wrong, password: "bridge-down" }, 503)).code, "BRIDGE_UNAVAILABLE");
  assert.equal(await prisma.bridgeConnection.count({ where: { userId: user.id } }), 0);

  await user.api("PUT", "/bridge/connection", { identifier: "EMP1001", password: "bridge-demo" });
  const connection = await user.api("GET", "/bridge/connection");
  assert.equal(connection.status, "CONNECTED");
  assert.equal(connection.maskedIdentifier, "EM***01");
  assert.ok(!JSON.stringify(connection).includes("bridge-demo"));
  const secrets = await prisma.storedSecret.findMany();
  assert.ok(!JSON.stringify(secrets).includes("bridge-demo"));
});

test("the saved connection can be checked again without entering the token", async () => {
  const user = await createUser({ connected: false });
  const check = (status) => user.api("POST", "/bridge/connection/check", undefined, status);
  assert.equal((await check(404)).code, "BRIDGE_NOT_CONNECTED");

  await user.api("PUT", "/bridge/connection", { agentToken: "bridge-agent-demo" });
  const saved = await prisma.bridgeConnection.findFirst({ where: { userId: user.id } });
  const working = await check();
  assert.equal(working.status, "CONNECTED");
  assert.ok(new Date(working.lastVerifiedAt) >= saved.lastVerifiedAt);
  assert.ok(!JSON.stringify(working).includes("bridge-agent-demo"));

  await user.simulate({ loginState: "EXPIRED" });
  const expired = await check();
  assert.deepEqual([expired.status, expired.reason, expired.lastVerifiedAt], ["NEEDS_ATTENTION", "LOGIN_EXPIRED", working.lastVerifiedAt]);
  assert.deepEqual(await user.api("GET", "/bridge/connection"), expired);

  // Works again, so nobody has to enter the token again.
  await user.simulate({ loginState: "VALID" });
  const repaired = await check();
  assert.deepEqual([repaired.status, repaired.reason], ["CONNECTED", null]);
  assert.equal((await prisma.bridgeConnection.findFirst({ where: { userId: user.id } })).secretRef, saved.secretRef);
});

test("agent connection verifies before saving, runs a call, and removes the secret on disconnect", async () => {
  const user = await createUser({ connected: false });
  const { testAgentToken: agentToken } = await user.api("GET", "/bridge/config");
  assert.equal(agentToken, "bridge-agent-demo");
  const credentials = { agentToken };
  const path = "/bridge/connection";
  const current = () => prisma.bridgeConnection.findFirst({ where: { userId: user.id } });
  for (const body of [{ agentToken: " " }, { agentToken, identifier: "other" }, { agentToken, password: "bridge-demo" }]) {
    await user.api("PUT", path, body, 400);
  }
  assert.deepEqual(await user.api("POST", path + "/test", credentials), { verified: true });
  assert.equal(await current(), null);
  const saved = await user.api("PUT", path, credentials);
  assert.equal(saved.maskedIdentifier, "AG***01");
  assert.equal(saved.status, "CONNECTED");
  assert.deepEqual(await user.api("GET", path), saved);
  const { secretRef } = await current();
  const where = { id: secretRef.split(":")[1] };
  const secret = await prisma.storedSecret.findUniqueOrThrow({ where });
  assert.ok(!JSON.stringify([secret, saved, await current()]).includes(agentToken));

  const rejected = await user.api("PUT", path, { agentToken: user.token }, 422);
  assert.equal(rejected.code, "BRIDGE_INVALID_CREDENTIALS");
  assert.ok(!JSON.stringify(rejected).includes(user.token));
  assert.equal((await current()).secretRef, secretRef);

  const schedule = await user.create();
  await user.advanceTo("2027-01-04 10:10");
  assert.equal((await user.calls(schedule.id))[0].status, "IN_PROGRESS");
  await user.api("PUT", path, { identifier: "AGENT1001", password: "bridge-demo" }, 409);
  await user.advanceTo("2027-01-04 11:00");
  assert.equal((await user.calls(schedule.id))[0].status, "COMPLETED");
  await user.api("DELETE", path);
  assert.equal(await prisma.storedSecret.findUnique({ where }), null);
});

test("an expired agent connection requires manual replacement and never joins as a guest", async () => {
  const user = await createUser({ connected: false });
  const path = "/bridge/connection";
  const credentials = { agentToken: "bridge-agent-demo" };
  await user.api("PUT", path, credentials);
  const schedule = await user.create(standup());
  await user.simulate({ loginState: "EXPIRED" });
  await user.advanceTo("2027-01-04 11:00");
  const [first] = await user.calls(schedule.id);
  assert.deepEqual([first.status, first.reason, first.joinedAt], ["FAILED", "LOGIN_EXPIRED", null]);
  assert.equal((await user.api("GET", path)).status, "NEEDS_ATTENTION");
  assert.equal((await user.notifications())[0].type, "BRIDGE_ATTENTION");
  await user.simulate({ loginState: "VALID" });
  await user.api("PUT", path, credentials);
  await user.advanceTo("2027-01-05 11:00");
  assert.equal((await user.calls(schedule.id))[1].status, "COMPLETED");
});

test("A02 another user sees nothing", async () => {
  const [a, b] = await Promise.all([createUser(), createUser()]);
  const schedule = await a.create(standup({ summaryEnabled: true }));
  await a.advanceTo("2027-01-04 11:00");
  const [call] = await a.calls(schedule.id);
  const [notification] = await a.notifications();

  const attempts = [
    ["GET", `/schedules/${schedule.id}`],
    ["PATCH", `/schedules/${schedule.id}`, { meetingName: "Mine" }],
    ["DELETE", `/schedules/${schedule.id}`],
    ["DELETE", `/schedules/${schedule.id}/history`],
    ["GET", `/schedules/${schedule.id}/duplicate`],
    ["POST", `/schedules/${schedule.id}/changes/preview`, { meetingName: "Mine" }],
    ["POST", `/schedules/${schedule.id}/pause`],
    ["POST", `/schedules/${schedule.id}/resume`],
    ["GET", `/calls/${call.id}`],
    ["GET", `/calls/${call.id}/link`],
    ["PATCH", `/calls/${call.id}`, { summaryEnabled: false }],
    ["POST", `/calls/${call.id}/skip`],
    ["POST", `/calls/${call.id}/leave`],
    ["DELETE", `/calls/${call.id}`],
    ["GET", `/summaries/${call.id}`],
    ["POST", `/summaries/${call.id}/retry`],
    ["DELETE", `/summaries/${call.id}`],
    ["POST", `/notifications/${notification.id}/read`],
    ["POST", `/simulation/calls/${call.id}/events`, { event: "HOST_END" }],
  ];
  for (const [method, path, body] of attempts) await b.api(method, path, body, 404);
  for (const path of ["/schedules", "/calls", "/summaries", "/notifications", `/calls?scheduleId=${schedule.id}`]) {
    assert.equal((await b.api("GET", path)).totalCount, 0, path);
  }
  await request("GET", `/calls/${call.id}`, { status: 401 });
});

test("A03 a repeated submission creates one schedule, one call, one join and one exit", async () => {
  const user = await createUser();
  const input = scheduleInput();
  const answers = await Promise.all([1, 2, 3].map(() => fetchCreate(user, input)));
  assert.deepEqual(answers.map((item) => item.status).sort(), [200, 200, 201]);
  assert.equal(new Set(answers.map((item) => item.id)).size, 1);

  await user.advanceTo("2027-01-04 12:00");
  const calls = await user.calls(answers[0].id);
  assert.equal(calls.length, 1);
  const detail = await user.api("GET", `/calls/${calls[0].id}`);
  assert.equal(detail.status, "COMPLETED");
  assert.equal(detail.connectedSeconds, 1800);
  assert.equal(detail.joinedAt, ist("2027-01-04 10:00").toISOString());
  assert.equal(detail.leftAt, ist("2027-01-04 10:30").toISOString());
  assert.equal(detail.connections.length, 1);
  assert.equal((await user.api("GET", `/schedules/${answers[0].id}`)).status, "FINISHED");
});

async function fetchCreate(user, input) {
  // Either answer is correct for a repeated request, so the status is read from the result.
  try {
    return { status: 201, id: (await user.api("POST", "/schedules", input, 201)).id };
  } catch {
    return { status: 200, id: (await user.api("POST", "/schedules", input, 200)).id };
  }
}

test("A04 the weekday example shows five dates, no weekend, and continues on Monday", async () => {
  const user = await createUser();
  const { requestId: _id, meetingName: _name, ...rule } = scheduleInput(standup());
  const preview = await user.api("POST", "/schedules/preview", rule);
  assert.equal(preview.description, "Every Monday to Friday, 10:00–10:30 AM IST, starting 4 January 2027");
  assert.deepEqual(dates(preview.calls), ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"]);
  assert.ok(preview.hasMoreDates && preview.calls.every((call) => call.hasLink));

  const schedule = await user.create(standup());
  assert.equal(schedule.status, "SCHEDULED");
  await user.advanceTo("2027-01-08 12:00");
  const current = await user.api("GET", `/schedules/${schedule.id}`);
  assert.equal(current.status, "SCHEDULED");
  assert.equal(current.nextCall.localDate, "2027-01-11");
  const past = await user.calls(schedule.id, "&scope=past");
  assert.equal(past.filter((call) => call.status === "COMPLETED").length, 5);
});

test("A05 Tuesday and Thursday run through the inclusive last date, then the schedule finishes", async () => {
  const user = await createUser();
  const schedule = await user.create(standup({ weekdays: [2, 4], untilDate: "2027-01-14" }));
  await user.advanceTo("2027-01-20 08:00");
  const calls = await user.calls(schedule.id);
  assert.deepEqual(dates(calls), ["2027-01-05", "2027-01-07", "2027-01-12", "2027-01-14"]);
  assert.ok(calls.every((call) => call.status === "COMPLETED"));
  assert.equal((await user.api("GET", `/schedules/${schedule.id}`)).status, "FINISHED");
});

test("A06 the Saturday example uses each link once and skips the date without a link", async () => {
  const user = await createUser({ now: "2027-01-07 12:00" });
  const schedule = await user.create(townHall({ meetingUrl: link("first-link") }));
  assert.ok(schedule.warnings.includes("LINKS_NEEDED"));
  const [first, second, third] = await user.calls(schedule.id);
  assert.deepEqual([first.status, second.status, third.status], ["SCHEDULED", "NEEDS_LINK", "NEEDS_LINK"]);

  await user.advanceTo("2027-01-14 12:00");
  const before = await user.api("GET", `/calls/${first.id}`);
  const updated = await user.api("PATCH", `/calls/${second.id}`, { meetingUrl: link("second-link") });
  assert.equal(updated.status, "SCHEDULED");
  assert.deepEqual(await user.api("GET", `/calls/${first.id}`), before);

  await user.advanceTo("2027-01-23 12:00");
  assert.deepEqual(results(await user.calls(schedule.id)).slice(0, 3), [
    "2027-01-09 COMPLETED SCHEDULED_END",
    "2027-01-16 COMPLETED SCHEDULED_END",
    "2027-01-23 SKIPPED MISSING_LINK",
  ]);
  assert.equal((await user.api("GET", `/calls/${first.id}/link`)).meetingUrl, link("first-link"));
  assert.equal((await user.api("GET", `/calls/${second.id}/link`)).meetingUrl, link("second-link"));
  const reminders = (await user.notifications()).filter((item) => item.type === "LINK_NEEDED");
  assert.equal(reminders.length, 1);
  assert.equal(reminders[0].callId, third.id);
  assert.equal(reminders[0].createdAt, ist("2027-01-22 09:45").toISOString());
});

test("A07 overrides, skipped dates and past calls survive an edit of future times", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  await user.advanceTo("2027-01-04 12:00");
  const [monday, tuesday, wednesday, thursday] = await user.calls(schedule.id);
  const before = await user.api("GET", `/calls/${monday.id}`);

  await user.api("PATCH", `/calls/${tuesday.id}`, { startTime: "15:00", endTime: "15:30" });
  await user.api("POST", `/calls/${wednesday.id}/skip`);

  const change = { startTime: "11:00", endTime: "11:30" };
  const preview = await user.api("POST", `/schedules/${schedule.id}/changes/preview`, change);
  assert.deepEqual(dates(preview.overriddenCalls), ["2027-01-05"]);
  assert.ok(!dates(preview.calls).includes("2027-01-06"));
  assert.equal((await user.api("PATCH", `/schedules/${schedule.id}`, change, 409)).code, "OVERRIDES_EXIST");
  await user.api("PATCH", `/schedules/${schedule.id}`, { ...change, overridePolicy: "KEEP" });

  assert.deepEqual(await user.api("GET", `/calls/${monday.id}`), before);
  // The old 10:00 trigger does nothing.
  await user.advanceTo("2027-01-07 10:20");
  assert.equal((await user.api("GET", `/calls/${thursday.id}`)).status, "SCHEDULED");
  await user.advanceTo("2027-01-07 12:00");
  const calls = await user.calls(schedule.id);
  assert.deepEqual(results(calls).slice(0, 4), [
    "2027-01-04 COMPLETED SCHEDULED_END",
    "2027-01-05 COMPLETED SCHEDULED_END",
    "2027-01-06 SKIPPED SKIPPED_BY_USER",
    "2027-01-07 COMPLETED SCHEDULED_END",
  ]);
  assert.equal(calls[1].joinedAt, ist("2027-01-05 15:00").toISOString());
  assert.equal(calls[3].joinedAt, ist("2027-01-07 11:00").toISOString());
});

test("A08 a call that passed during a pause is not joined later", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  await user.advanceTo("2027-01-04 09:00");
  assert.equal((await user.api("POST", `/schedules/${schedule.id}/pause`)).status, "PAUSED");
  await user.advanceTo("2027-01-04 11:00");
  const resumed = await user.api("POST", `/schedules/${schedule.id}/resume`);
  assert.equal(resumed.status, "SCHEDULED");
  assert.equal(resumed.nextCall.localDate, "2027-01-05");
  const [monday] = await user.calls(schedule.id);
  assert.deepEqual([monday.status, monday.reason, monday.joinedAt], ["SKIPPED", "SCHEDULE_PAUSED", null]);
});

test("A09 invalid input gets a specific error and creates nothing", async () => {
  const user = await createUser();
  await user.create();
  const cases = [
    [{ startDate: "2027-01-05", meetingUrl: "https://evil.example/m/abc" }, 422, "INVALID_MEETING_LINK"],
    [{ startDate: "2027-01-05", meetingUrl: "https://meet.example.test.evil.example/m/abc" }, 422, "INVALID_MEETING_LINK"],
    [{ startDate: "2027-01-05", meetingUrl: "https://user:pass@meet.example.test/m/abc" }, 422, "INVALID_MEETING_LINK"],
    [{ startDate: "2027-01-05", meetingUrl: "http://meet.example.test/m/abc" }, 422, "INVALID_MEETING_LINK"],
    [{ startDate: "2027-01-05", meetingUrl: "https://meet.example.test:8443/m/abc" }, 422, "INVALID_MEETING_LINK"],
    [{ startDate: "2027-01-05", meetingUrl: "https://meet.example.test/m/../admin" }, 422, "INVALID_MEETING_LINK"],
    [{ startDate: "2027-01-05", meetingUrl: "https://127.0.0.1/m/abc" }, 422, "INVALID_MEETING_LINK"],
    [{ startDate: "2027-01-05", meetingUrl: "javascript:alert(1)" }, 422, "INVALID_MEETING_LINK"],
    [standup({ startDate: "2027-01-05", weekdays: [] }), 422, "WEEKDAYS_REQUIRED"],
    [{ startDate: "2027-01-05", startTime: "11:00", endTime: "10:00" }, 422, "END_BEFORE_START"],
    [{ startDate: "2026-12-31" }, 422, "START_IN_PAST"],
    [standup({ startDate: "2027-01-06", untilDate: "2027-01-05" }), 422, "UNTIL_BEFORE_START"],
    [standup({ weekdays: [6], startDate: "2027-01-04", untilDate: "2027-01-08" }), 422, "NO_FUTURE_DATES"],
    [{ startDate: "2027-01-05", microphone: true }, 422, "MEDIA_UNAVAILABLE"],
    [{ startDate: "2027-01-05", meetingName: "   " }, 400, "VALIDATION_ERROR"],
    [{ startDate: "2027-02-30" }, 400, "VALIDATION_ERROR"],
    [{ startTime: "10:15", endTime: "10:45" }, 409, "SCHEDULE_CONFLICT"],
    [standup({ startTime: "10:29", endTime: "11:00" }), 409, "SCHEDULE_CONFLICT"],
  ];
  for (const [input, status, code] of cases) {
    const error = await user.create(input, status);
    assert.equal(error.code, code, JSON.stringify(input));
  }
  const conflict = await user.create({ startTime: "10:15", endTime: "10:45" }, 409);
  assert.equal(conflict.error, "This overlaps with “Daily standup” on 4 January 2027, 10:00–10:30 AM IST.");
  assert.equal(await prisma.schedule.count({ where: { userId: user.id } }), 1);
  await user.create({ meetingName: "Adjacent", startTime: "10:30", endTime: "11:00" });
});

test("A10 a new account timezone does not move existing calls", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  const before = await user.calls(schedule.id);
  await user.api("PATCH", "/users/me", { timezone: "America/New_York" });
  assert.deepEqual(await user.calls(schedule.id), before);
  assert.equal((await user.api("GET", `/schedules/${schedule.id}`)).timezone, "Asia/Kolkata");
});

test("A11 unconfirmed media, extra verification and denied entry never count as a join", async () => {
  const cases = [
    [{ mediaConfirmed: false }, "MEDIA_UNCONFIRMED", "CALL_FAILED"],
    [{ loginState: "VERIFICATION_REQUIRED" }, "VERIFICATION_REQUIRED", "BRIDGE_ATTENTION"],
    [{ loginState: "EXPIRED" }, "LOGIN_EXPIRED", "BRIDGE_ATTENTION"],
    [{ admission: "DENY" }, "ADMISSION_DENIED", "CALL_FAILED"],
    [{ linkState: "EXPIRED" }, "INVALID_LINK", "CALL_FAILED"],
  ];
  for (const [settings, reason, alert] of cases) {
    const user = await createUser();
    const schedule = await user.create();
    await user.simulate(settings);
    await user.advanceTo("2027-01-04 12:00");
    const [call] = await user.calls(schedule.id);
    assert.deepEqual([call.status, call.reason, call.joinedAt, call.connectedSeconds], ["FAILED", reason, null, null]);
    assert.deepEqual((await user.notifications()).map((item) => item.type), [alert]);
    const expected = alert === "BRIDGE_ATTENTION" ? "NEEDS_ATTENTION" : "CONNECTED";
    assert.equal((await user.api("GET", "/bridge/connection")).status, expected);
  }
});

test("A12 an early host end, a real gap and a repeated job are recorded correctly", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  await user.advanceTo("2027-01-04 10:24");
  const [monday, tuesday, wednesday] = await user.calls(schedule.id);
  assert.equal(monday.status, "IN_PROGRESS");
  const step = { callId: monday.id, type: "START" };
  await Promise.all([runStep(step, ist("2027-01-04 10:24")), runStep(step, ist("2027-01-04 10:24"))]);
  const ended = await user.event(monday.id, "HOST_END");
  assert.deepEqual([ended.status, ended.reason], ["COMPLETED", "HOST_ENDED"]);
  assert.ok(Math.abs(ended.connectedSeconds - 24 * 60) <= 2);
  assert.equal((await user.api("GET", `/calls/${monday.id}`)).connections.length, 1);

  // The connection drops and the second automatic attempt works.
  await user.advanceTo("2027-01-05 10:10");
  await user.event(tuesday.id, "NETWORK_DROP", { recoverOnAttempt: 2 });
  assert.equal((await user.api("GET", `/calls/${tuesday.id}`)).status, "RECONNECTING");
  await user.advanceTo("2027-01-05 11:00");
  const gap = await user.api("GET", `/calls/${tuesday.id}`);
  assert.deepEqual([gap.status, gap.reconnectAttempts, gap.connections.length], ["COMPLETED", 2, 2]);
  assert.ok(Math.abs(gap.connectedSeconds - (30 * 60 - 90)) <= 2, String(gap.connectedSeconds));

  // The connection never returns: two attempts, then it stops.
  await user.advanceTo("2027-01-06 10:10");
  await user.event(wednesday.id, "NETWORK_DROP");
  await user.advanceTo("2027-01-06 10:20");
  const lost = await user.api("GET", `/calls/${wednesday.id}`);
  assert.deepEqual([lost.status, lost.reason, lost.reconnectAttempts], ["FAILED", "CONNECTION_LOST", 2]);
  assert.ok(Math.abs(lost.connectedSeconds - 600) <= 2);
});

test("A13 two calls of one schedule have their own summaries", async () => {
  const user = await createUser();
  const schedule = await user.create(standup({ summaryEnabled: true }));
  await user.advanceTo("2027-01-05 12:00");
  const [monday, tuesday] = await user.calls(schedule.id);
  const [first, second] = [
    await user.api("GET", `/summaries/${monday.id}`),
    await user.api("GET", `/summaries/${tuesday.id}`),
  ];
  assert.deepEqual([first.status, second.status], ["READY", "READY"]);
  assert.notDeepEqual(first.content.discussionPoints, second.content.discussionPoints);
  assert.ok(first.content.overview.includes("4 January 2027") && second.content.overview.includes("5 January 2027"));
  assert.ok(first.content.isSimulated && !first.content.isPartial);
  assert.equal((await user.api("GET", "/summaries")).totalCount, 2);
  assert.equal((await user.api("GET", "/summaries?dateFrom=2027-01-05")).totalCount, 1);

  await user.api("DELETE", `/summaries/${monday.id}`, undefined, 204);
  assert.equal((await user.api("GET", `/summaries/${monday.id}`)).status, "UNAVAILABLE");
  assert.equal((await user.api("GET", `/summaries/${tuesday.id}`)).status, "READY");
});

test("A14 a summary that is off, unavailable or failed does not change the call result", async () => {
  const user = await createUser();
  const schedule = await user.create(standup({ summaryEnabled: true }));
  const [monday, tuesday, wednesday] = await user.calls(schedule.id);
  await user.api("PATCH", `/calls/${monday.id}`, { summaryEnabled: false });
  await user.advanceTo("2027-01-04 12:00");
  await user.simulate({ captionsAvailable: false });
  await user.advanceTo("2027-01-05 12:00");
  await user.simulate({ captionsAvailable: true, summaryOutcome: "FAIL" });
  await user.advanceTo("2027-01-06 12:00");

  const calls = await user.calls(schedule.id, "&scope=past");
  assert.deepEqual(calls.map((call) => [call.status, call.summary.status]), [
    ["COMPLETED", "OFF"],
    ["COMPLETED", "UNAVAILABLE"],
    ["COMPLETED", "FAILED"],
  ]);
  assert.equal(calls[1].id, tuesday.id);

  await user.simulate({ summaryOutcome: "SUCCESS" });
  await user.api("POST", `/summaries/${wednesday.id}/retry`, undefined, 202);
  await summaryService.generate(wednesday.id);
  assert.equal((await user.api("GET", `/summaries/${wednesday.id}`)).status, "READY");
  assert.equal((await user.api("GET", `/calls/${wednesday.id}`)).connections.length, 1);
  await user.api("POST", `/summaries/${wednesday.id}/retry`, undefined, 409);
});

test("A15 cancelled and expired calls are never joined, and alerts are not repeated", async () => {
  const user = await createUser();
  const cancelled = await user.create(standup());
  const late = await user.create({ meetingName: "Late", startTime: "12:00", endTime: "12:30" });
  await user.advanceTo("2027-01-04 09:00");
  const [monday] = await user.calls(cancelled.id);
  assert.equal((await user.api("DELETE", `/schedules/${cancelled.id}`)).status, "CANCELLED");
  await runStep({ callId: monday.id, type: "START" }, ist("2027-01-04 10:00"));
  assert.equal((await user.api("GET", `/calls/${monday.id}`)).status, "CANCELLED");

  // The worker was down and finds the call six minutes too late, twice.
  const [call] = await user.calls(late.id);
  for (let i = 0; i < 2; i += 1) await runStep({ callId: call.id, type: "START" }, ist("2027-01-04 12:06"));
  const missed = await user.api("GET", `/calls/${call.id}`);
  assert.deepEqual([missed.status, missed.reason, missed.joinedAt], ["SKIPPED", "START_MISSED", null]);
  assert.equal((await user.notifications()).filter((item) => item.callId === call.id).length, 1);
});

test("A16 the reminder leads to one date, and only that date changes", async () => {
  const user = await createUser({ now: "2027-01-07 12:00" });
  const schedule = await user.create(townHall());
  await user.advanceTo("2027-01-15 12:00");
  const [reminder] = await user.notifications();
  assert.deepEqual([reminder.type, reminder.action], ["LINK_NEEDED", "ADD_LINK"]);
  const before = await user.calls(schedule.id);
  const updated = await user.api("PATCH", `/calls/${reminder.callId}`, { meetingUrl: link("week-two") });
  assert.deepEqual([updated.localDate, updated.status], ["2027-01-16", "SCHEDULED"]);
  const afterwards = await user.calls(schedule.id);
  assert.deepEqual(
    afterwards.filter((call) => call.id !== updated.id),
    before.filter((call) => call.id !== updated.id),
  );
});

test("A17 the simulation is labelled", async () => {
  const user = await createUser({ connected: false });
  const config = await user.api("GET", "/bridge/config");
  assert.deepEqual([config.executionEnabled, config.browserConfigured, config.agentClaimRequired], [true, false, false]);
  assert.deepEqual([config.mode, config.isSimulation], ["SIMULATION", true]);
  assert.equal(config.capabilities.microphone.available, false);
});

test("A18 disconnecting Bridge ends the running call, pauses schedules and deletes the password", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  await user.advanceTo("2027-01-04 10:10");
  const [monday] = await user.calls(schedule.id);
  const { secretRef } = await prisma.bridgeConnection.findFirst({ where: { userId: user.id } });
  const impact = await user.api("GET", "/bridge/connection/impact");
  assert.deepEqual([impact.activeCall.id, impact.affectedSchedules], [monday.id, 1]);

  const result = await user.api("DELETE", "/bridge/connection");
  assert.deepEqual([result.endedCallId, result.pausedSchedules], [monday.id, 1]);
  const call = await user.api("GET", `/calls/${monday.id}`);
  assert.deepEqual([call.status, call.reason], ["COMPLETED", "BRIDGE_DISCONNECTED"]);
  assert.equal(await prisma.storedSecret.count({ where: { id: secretRef.split(":")[1] } }), 0);
  assert.equal((await user.api("POST", `/schedules/${schedule.id}/resume`, undefined, 409)).code, "BRIDGE_NOT_CONNECTED");
  assert.equal((await user.create({ startTime: "17:00", endTime: "17:30" }, 409)).code, "BRIDGE_NOT_CONNECTED");

  // Connecting again does not resume anything by itself.
  await user.api("PUT", "/bridge/connection", { identifier: "EMP1001", password: "bridge-demo" });
  const paused = await user.api("GET", `/schedules/${schedule.id}`);
  assert.deepEqual([paused.status, paused.pauseReason], ["PAUSED", "BRIDGE_DISCONNECTED"]);
  assert.equal((await user.api("POST", `/schedules/${schedule.id}/resume`)).status, "SCHEDULED");
});
