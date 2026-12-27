import assert from "node:assert/strict";
import { after, test } from "node:test";
import { checkDatabase } from "../src/config/database.js";
import { createUser, ist, link, prisma, standup, stop, townHall } from "./helpers.js";

// Rules from PRODUCT.md sections 5 to 8 that the acceptance scenarios do not reach.

after(stop);

const dates = (calls) => calls.map((call) => call.localDate);

test("times are stored as exact instants", async () => {
  await checkDatabase();
  const user = await createUser();
  const schedule = await user.create(standup());
  await user.api("PATCH", `/schedules/${schedule.id}`, { startTime: "11:00", endTime: "11:30" });
  const [row] = await prisma.$queryRaw`
    SELECT to_char("startAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS utc FROM "calls"
    WHERE "scheduleId" = ${schedule.id} ORDER BY "startAt" LIMIT 1`;
  assert.equal(row.utc, "2027-01-04 05:30");
});

test("two overlapping schedules sent at the same moment: only one is saved", async () => {
  const user = await createUser();
  const answers = await Promise.allSettled([
    user.create(standup({ meetingName: "One" })),
    user.create(standup({ meetingName: "Two", startTime: "10:15", endTime: "10:45" })),
  ]);
  assert.deepEqual(answers.map((item) => item.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(await prisma.schedule.count({ where: { userId: user.id } }), 1);
});

test("a date far ahead is checked against an open series that has no row for it yet", async () => {
  const user = await createUser();
  await user.create(standup());
  const far = { meetingName: "Far", startDate: "2027-09-06", startTime: "10:10", endTime: "10:20" };
  assert.match((await user.create(far, 409)).error, /6 September 2027/);
  await user.create({ ...far, startDate: "2027-09-04" });
  // And the other way round: a new series against a saved far date.
  const series = standup({ meetingName: "Weekend", weekdays: [6], startTime: "10:00", endTime: "11:00" });
  assert.match((await user.create(series, 409)).error, /“Far” on 4 September 2027/);
});

test("an open series never runs out of dates", async () => {
  const user = await createUser();
  const schedule = await user.create(standup({ weekdays: [1] }));
  for (const day of ["2027-01-31", "2027-02-28", "2027-03-30", "2027-04-29"]) await user.advanceTo(`${day} 08:00`);
  const calls = await user.calls(schedule.id);
  assert.equal(calls.filter((call) => call.status === "COMPLETED").length, 17);
  assert.ok(calls.filter((call) => call.status === "SCHEDULED").length >= 5);
  assert.equal(new Set(dates(calls)).size, calls.length);
});

test("local clock time stays the same across daylight saving changes", async () => {
  const user = await createUser({ now: "2027-03-10 08:00" });
  const zone = "America/New_York";
  const daily = { type: "RECURRING", weekdays: [1, 2, 3, 4, 5, 6, 7], startDate: "2027-03-13", timezone: zone };
  const morning = await user.create({ ...daily, startTime: "09:00", endTime: "09:30" });
  assert.deepEqual((await user.calls(morning.id)).slice(0, 2).map((call) => call.startAt), [
    "2027-03-13T14:00:00.000Z",
    "2027-03-14T13:00:00.000Z",
  ]);

  const night = await user.create({ ...daily, startTime: "02:15", endTime: "02:45" });
  const missing = (await user.calls(night.id))[1];
  assert.deepEqual([missing.status, missing.reason, missing.timeIssue], ["SKIPPED", "NONEXISTENT_TIME", "NONEXISTENT"]);
  assert.ok((await user.notifications()).some((item) => item.type === "TIME_REVIEW" && item.callId === missing.id));
  const fixed = await user.api("PATCH", `/calls/${missing.id}`, { startTime: "03:15", endTime: "03:45" });
  assert.deepEqual([fixed.status, fixed.reason, fixed.startAt], ["SCHEDULED", null, "2027-03-14T07:15:00.000Z"]);

  const once = { startDate: "2027-03-14", startTime: "02:15", endTime: "02:45", timezone: zone };
  assert.equal((await user.create(once, 422)).code, "INVALID_LOCAL_TIME");
});

test("a repeated local time in autumn is scheduled once", async () => {
  const user = await createUser({ now: "2027-11-01 08:00" });
  const schedule = await user.create({ startDate: "2027-11-07", startTime: "01:15", endTime: "01:45", timezone: "America/New_York" });
  const calls = await user.calls(schedule.id);
  assert.deepEqual(calls.map((call) => [call.startAt, call.timeIssue]), [["2027-11-07T05:15:00.000Z", "AMBIGUOUS"]]);
});

test("editing from a selected call leaves earlier calls alone", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  const calls = await user.calls(schedule.id);
  const change = { fromCallId: calls[3].id, weekdays: [4], meetingUrl: link("new-room"), startTime: "09:00", endTime: "09:20" };
  const preview = await user.api("POST", `/schedules/${schedule.id}/changes/preview`, change);
  assert.equal(preview.description, "Every Thursday, 9:00–9:20 AM IST, starting 7 January 2027");
  await user.api("PATCH", `/schedules/${schedule.id}`, change);
  const changed = await user.calls(schedule.id);
  assert.deepEqual(changed.slice(0, 3), calls.slice(0, 3));
  assert.deepEqual(dates(changed).slice(3, 6), ["2027-01-07", "2027-01-14", "2027-01-21"]);
  assert.equal(changed[3].id, calls[3].id);
  assert.equal((await user.api("GET", `/calls/${calls[0].id}/link`)).meetingUrl, link());
  assert.equal((await user.api("GET", `/calls/${calls[3].id}/link`)).meetingUrl, link("new-room"));
});

test("overrides are kept or replaced as the user chooses", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  const [monday, tuesday] = await user.calls(schedule.id);
  await user.api("PATCH", `/calls/${monday.id}`, { meetingUrl: link("special") });
  await user.api("PATCH", `/schedules/${schedule.id}`, { meetingUrl: link("second"), overridePolicy: "KEEP" });
  const linkOf = async (call) => (await user.api("GET", `/calls/${call.id}/link`)).meetingUrl;
  assert.deepEqual([await linkOf(monday), await linkOf(tuesday)], [link("special"), link("second")]);
  await user.api("PATCH", `/schedules/${schedule.id}`, { meetingUrl: link("third"), overridePolicy: "REPLACE" });
  assert.deepEqual([await linkOf(monday), await linkOf(tuesday)], [link("third"), link("third")]);
  // Removing an own link returns to the link of the series.
  await user.api("PATCH", `/calls/${monday.id}`, { meetingUrl: link("special") });
  assert.equal((await user.api("PATCH", `/calls/${monday.id}`, { meetingUrl: null })).overrides.link, false);
  assert.equal(await linkOf(monday), link("third"));
});

test("switching between one link and a link for each call", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  await user.api("PATCH", `/schedules/${schedule.id}`, { linkMode: "NEW_LINK_EACH_CALL" });
  let calls = await user.calls(schedule.id);
  assert.deepEqual(calls.slice(0, 3).map((call) => call.status), ["SCHEDULED", "NEEDS_LINK", "NEEDS_LINK"]);
  const path = `/schedules/${schedule.id}`;
  assert.equal((await user.api("PATCH", path, { meetingUrl: link("x") }, 422)).code, "LINK_PER_CALL");
  assert.equal((await user.api("PATCH", path, { linkMode: "SAME_LINK" }, 422)).code, "LINK_REQUIRED");
  await user.api("PATCH", path, { linkMode: "SAME_LINK", meetingUrl: link("all"), overridePolicy: "KEEP" });
  calls = await user.calls(schedule.id);
  assert.ok(calls.every((call) => call.status === "SCHEDULED"));
});

test("editing a one-time call and its schedule means the same thing", async () => {
  const user = await createUser();
  const schedule = await user.create();
  const [call] = await user.calls(schedule.id);
  await user.api("PATCH", `/calls/${call.id}`, { startTime: "12:00", endTime: "12:30" });
  assert.equal((await user.api("GET", `/schedules/${schedule.id}`)).startTime, "12:00");
  await user.api("PATCH", `/schedules/${schedule.id}`, { startDate: "2027-01-06" });
  const [moved, ...others] = await user.calls(schedule.id);
  assert.equal(others.length, 0);
  assert.deepEqual([moved.id, moved.localDate, moved.startTime], [call.id, "2027-01-06", "12:00"]);
  await user.advanceTo("2027-01-05 08:00");
  assert.equal((await user.api("PATCH", `/schedules/${schedule.id}`, { startDate: "2027-01-04" }, 422)).code, "START_IN_PAST");
});

test("an overlap that appeared during a pause blocks the resume", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  await user.api("POST", `/schedules/${schedule.id}/pause`);
  await user.create({ meetingName: "Blocker" });
  assert.match((await user.api("POST", `/schedules/${schedule.id}/resume`, undefined, 409)).error, /Blocker/);
});

test("deleting during a call lets it finish and keeps the past", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  await user.advanceTo("2027-01-05 10:10");
  const deleted = await user.api("DELETE", `/schedules/${schedule.id}`);
  assert.equal(deleted.status, "CANCELLED");
  assert.ok(deleted.activeCallId);
  await user.advanceTo("2027-01-06 12:00");
  const calls = await user.calls(schedule.id);
  assert.deepEqual(calls.slice(0, 3).map((call) => call.status), ["COMPLETED", "COMPLETED", "CANCELLED"]);
  const result = await user.api("DELETE", `/schedules/${schedule.id}/history`);
  assert.equal(result.scheduleRemoved, true);
  await user.api("GET", `/schedules/${schedule.id}`, undefined, 404);
});

test("deleting the history of a running series does not bring old dates back", async () => {
  const user = await createUser();
  const schedule = await user.create(standup({ summaryEnabled: true }));
  await user.advanceTo("2027-01-05 12:00");
  assert.deepEqual(await user.api("DELETE", `/schedules/${schedule.id}/history`), { deletedCalls: 2, scheduleRemoved: false });
  assert.equal((await user.api("GET", "/summaries")).totalCount, 0);
  await user.api("PATCH", `/schedules/${schedule.id}`, { meetingName: "Renamed" });
  assert.equal(dates(await user.calls(schedule.id))[0], "2027-01-06");
});

test("waiting room: admitted later, denied, or never admitted", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  const [monday, tuesday, wednesday] = await user.calls(schedule.id);
  await user.simulate({ admission: "MANUAL" });

  await user.advanceTo("2027-01-04 10:05");
  assert.equal((await user.api("GET", `/calls/${monday.id}`)).status, "WAITING_FOR_HOST");
  const admitted = await user.event(monday.id, "ADMIT");
  assert.equal(admitted.status, "IN_PROGRESS");
  await user.event(monday.id, "ADMIT", {}, 409);

  await user.advanceTo("2027-01-05 10:05");
  assert.equal((await user.event(tuesday.id, "DENY")).reason, "ADMISSION_DENIED");

  await user.advanceTo("2027-01-06 11:00");
  const never = await user.api("GET", `/calls/${wednesday.id}`);
  assert.deepEqual([never.status, never.reason, never.connectedSeconds], ["FAILED", "NEVER_ADMITTED", null]);
});

test("a network error while joining is retried twice", async () => {
  const user = await createUser();
  const schedule = await user.create();
  await user.simulate({ admission: "NETWORK_ERROR" });
  await user.advanceTo("2027-01-04 10:00");
  const [joining] = await user.calls(schedule.id);
  assert.equal(joining.status, "RECONNECTING");
  await user.simulate({ admission: "AUTO" });
  await user.advanceTo("2027-01-04 10:10");
  const [joined] = await user.calls(schedule.id);
  assert.deepEqual([joined.status, joined.joinedAt], ["IN_PROGRESS", ist("2027-01-04 10:00").toISOString().replace("00.000", "30.000")]);
});

test("leave now ends the session, and adjacent calls run one after the other", async () => {
  const user = await createUser();
  const first = await user.create({ meetingName: "First" });
  const second = await user.create({ meetingName: "Second", startTime: "10:30", endTime: "11:00" });
  await user.advanceTo("2027-01-04 10:40");
  const [a] = await user.calls(first.id);
  const [b] = await user.calls(second.id);
  assert.deepEqual([a.status, b.status], ["COMPLETED", "IN_PROGRESS"]);
  const left = await user.api("POST", `/calls/${b.id}/leave`);
  assert.deepEqual([left.status, left.reason], ["COMPLETED", "USER_LEFT"]);
  await user.api("POST", `/calls/${b.id}/leave`, undefined, 409);
});

test("a missing link is reported at once when an edit moves the call inside 24 hours", async () => {
  const user = await createUser({ now: "2027-01-04 08:00" });
  const schedule = await user.create(townHall({ weekdays: [1, 2], startDate: "2027-01-04" }));
  assert.equal((await user.notifications()).length, 0);
  const tuesday = (await user.calls(schedule.id))[1];
  await user.api("PATCH", `/schedules/${schedule.id}`, { fromCallId: tuesday.id, startTime: "07:30", endTime: "08:00" });
  const [reminder, ...others] = await user.notifications();
  assert.deepEqual([reminder.type, reminder.callId, others.length], ["LINK_NEEDED", tuesday.id, 0]);
});

test("a duplicate has no date and no link", async () => {
  const user = await createUser();
  const schedule = await user.create(standup());
  const copy = await user.api("GET", `/schedules/${schedule.id}/duplicate`);
  assert.deepEqual([copy.meetingName, copy.startDate, copy.meetingUrl, copy.maskedLink], ["Daily standup", undefined, undefined, undefined]);
});

test("lists: filters, search, paging and masked links", async () => {
  const user = await createUser();
  await user.create(standup());
  await user.create(townHall());
  await user.advanceTo("2027-01-06 12:00");
  assert.equal((await user.api("GET", "/schedules?search=TOWN")).totalCount, 1);
  assert.equal((await user.api("GET", "/schedules?status=PAUSED")).totalCount, 0);
  const past = await user.api("GET", "/calls?scope=past&status=COMPLETED,FAILED&limit=2&skip=1&sortOrder=asc");
  assert.deepEqual([past.totalCount, dates(past.array)], [3, ["2027-01-05", "2027-01-06"]]);
  assert.equal((await user.api("GET", "/calls?dateFrom=2027-01-05&dateTo=2027-01-06")).totalCount, 2);
  const text = JSON.stringify(await user.api("GET", "/calls?limit=100")) + JSON.stringify(await user.api("GET", "/schedules"));
  assert.ok(!text.includes("daily-standup") && !text.includes("Ciphertext"));
  await user.api("GET", "/calls?status=WRONG", undefined, 400);
  await user.api("GET", "/calls?limit=1000", undefined, 400);
});

test("the dashboard separates schedules from calls and shows what needs action", async () => {
  const user = await createUser();
  await user.create(standup({ summaryEnabled: true }));
  await user.create(townHall());
  await user.advanceTo("2027-01-05 10:10");
  const dashboard = await user.api("GET", "/dashboard");
  assert.equal(dashboard.today, "2027-01-05");
  assert.deepEqual(dashboard.counts.schedules, { scheduled: 2, paused: 0 });
  assert.equal(dashboard.counts.callsToday, 1);
  assert.equal(dashboard.activeCalls.length, 1);
  assert.equal(dashboard.nextCall.localDate, "2027-01-06");
  assert.equal(dashboard.missingLinks[0].localDate, "2027-01-16");
  assert.equal(dashboard.recentSummaries.length, 1);
  assert.equal(dashboard.connection.status, "CONNECTED");
  // No worker runs during these tests.
  assert.equal(dashboard.service.status, "DEGRADED");
});

test("links with the meeting code in the query are accepted, masked and returned unchanged", async () => {
  const user = await createUser();
  const room = "https://rooms.example.test/room";
  const meetingUrl = `${room}?roomId=abcdabcd&lang=en`;
  const schedule = await user.create({ meetingUrl });
  assert.equal(schedule.maskedLink, "rooms.example.test/•••bcd");
  const [call] = await user.calls(schedule.id);
  assert.equal((await user.api("GET", `/calls/${call.id}/link`)).meetingUrl, meetingUrl);

  const refused = [
    room,
    `${room}?roomId=`,
    `${room}?room=abcdabcd`,
    `${room}?roomId=abcdabcd&roomId=other`,
    `${room}?roomId=a%2Fb`,
    `${room}/admin?roomId=abcdabcd`,
    "https://rooms.example.test/login?roomId=abcdabcd",
    "https://rooms.example.test/m/abcdabcd",
    "https://rooms.example.test.evil.example/room?roomId=abcdabcd",
    "http://rooms.example.test/room?roomId=abcdabcd",
  ];
  for (const link of refused) {
    const error = await user.create({ startDate: "2027-01-05", meetingUrl: link }, 422);
    assert.equal(error.code, "INVALID_MEETING_LINK", link);
  }
});
