import { randomUUID } from "node:crypto";
import { limits } from "../config/limits.js";
import * as callRepository from "../repositories/call.repository.js";
import * as scheduleRepository from "../repositories/schedule.repository.js";
import { AppError } from "../utils/app-error.js";
import { addDays, formatDate, formatTimeRange, localDateOf, resolveCallTimes } from "../utils/local-time.js";
import { listRuleDates } from "../utils/recurrence.js";
import { runChange } from "./change.service.js";
import * as clockService from "./clock.service.js";

// Works out which calls a schedule produces and whether they overlap others.

const later = (a, b) => (a > b ? a : b);

// Rows are created up to this local date. The worker keeps moving it forward.
export function rollingEnd(rule, now) {
  if (rule.type === "ONE_TIME") return rule.startDate;
  return addDays(later(localDateOf(now, rule.timezone), rule.startDate), limits.rollingDays);
}

// Future dates of a rule with exact times.
export function listFutureDates(rule, now, from, through) {
  return listRuleDates(rule, later(from, localDateOf(now, rule.timezone)), through)
    .map((localDate) => ({
      localDate,
      startTime: rule.startTime,
      endTime: rule.endTime,
      timezone: rule.timezone,
      ...resolveCallTimes({ localDate, ...rule }),
    }))
    .filter((date) => date.startAt > now);
}

export const isPlayable = (date) => date.timeIssue !== "NONEXISTENT";

// The fields of a call that depend on its date, link and schedule state.
export function describeUpcoming(call) {
  const state = isPlayable(call)
    ? { status: call.linkCiphertext ? "SCHEDULED" : "NEEDS_LINK", reason: null }
    : { status: "SKIPPED", reason: "NONEXISTENT_TIME" };
  const summary = !call.summaryEnabled
    ? { summaryStatus: "OFF", summaryReason: null }
    : isPlayable(call)
      ? { summaryStatus: "PENDING", summaryReason: null }
      : { summaryStatus: "UNAVAILABLE", summaryReason: "CALL_NOT_HELD" };
  return { ...state, ...summary };
}

export function buildCall(schedule, date, link) {
  const call = {
    id: randomUUID(),
    scheduleId: schedule.id,
    userId: schedule.userId,
    meetingName: schedule.meetingName,
    ...date,
    linkCiphertext: link?.linkCiphertext ?? null,
    maskedLink: link?.maskedLink ?? null,
    microphone: schedule.microphone,
    camera: schedule.camera,
      photoGalleryId: schedule.photoGalleryId ?? null,
    summaryEnabled: schedule.summaryEnabled,
  };
  return { ...call, ...describeUpcoming(call) };
}

// The link a date gets when nobody set one for that date.
export const inheritedLink = (schedule) => (schedule.linkMode === "SAME_LINK" ? schedule : null);

// ---------- Overlaps ----------

function firstOverlap(candidates, busy) {
  const a = [...candidates].sort((x, y) => x.startAt - y.startAt);
  const b = [...busy].sort((x, y) => x.startAt - y.startAt);
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    // Touching ends are fine: a call may start exactly when another one ends.
    if (a[i].startAt < b[j].endAt && b[j].startAt < a[i].endAt) return { candidate: a[i], busy: b[j] };
    if (a[i].endAt <= b[j].endAt) i += 1;
    else j += 1;
  }
  return null;
}

// In one timezone, clock times that never touch can never overlap on any date.
const canOverlap = (schedule, candidates) =>
  candidates.some(
    (date) =>
      date.timezone !== schedule.timezone ||
      (date.startTime < schedule.endTime && schedule.startTime < date.endTime),
  );

// Checks saved calls, and the later dates of open series that have no rows yet.
export async function findConflict({ userId, dates, now, excludeScheduleId, excludeCallId }, db) {
  const candidates = dates.filter(isPlayable);
  if (candidates.length === 0) return null;
  const from = new Date(Math.min(...candidates.map((date) => date.startAt.getTime())));
  const to = new Date(Math.max(...candidates.map((date) => date.endAt.getTime())));

  const [saved, series] = await Promise.all([
    callRepository.listBusy({ userId, from, to, excludeScheduleId, excludeCallId }, db),
    scheduleRepository.listOpenSeries(userId, excludeScheduleId, db),
  ]);
  const upcoming = series.filter((schedule) => canOverlap(schedule, candidates)).flatMap((schedule) => {
    const firstOpen = addDays(schedule.materializedThrough, 1);
    const start = later(firstOpen, addDays(localDateOf(from, schedule.timezone), -1));
    return listFutureDates(schedule, now, start, localDateOf(to, schedule.timezone))
      .filter(isPlayable)
      .map((date) => ({ ...date, scheduleId: schedule.id, meetingName: schedule.meetingName }));
  });
  return firstOverlap(candidates, [...saved, ...upcoming]);
}

export function conflictError({ busy }) {
  return new AppError(
    409,
    `This overlaps with “${busy.meetingName}” on ${formatDate(busy.localDate)}, ${formatTimeRange(busy)}.`,
    "SCHEDULE_CONFLICT",
  );
}

// Dates used for overlap checks reach much further than the saved rows.
export const listConflictDates = (rule, now, from) =>
  listFutureDates(
    rule,
    now,
    from,
    rule.type === "ONE_TIME"
      ? rule.startDate
      : addDays(later(localDateOf(now, rule.timezone), rule.startDate), limits.conflictHorizonDays),
  );

// ---------- Keeping a series going ----------

export const notifyTimeReview = (call, changes) =>
  changes.notify({
    type: "TIME_REVIEW",
    title: "Check a meeting time",
    body: `The clock changes on ${formatDate(call.localDate)}, so ${call.startTime}–${call.endTime} does not exist for “${call.meetingName}”. Choose another time.`,
    action: "EDIT_CALL",
    callId: call.id,
    scheduleId: call.scheduleId,
    dedupeKey: `time-review:${call.id}`,
  });

// Adds rows for the next dates. Existing rows, overrides and skipped dates are never touched.
export async function extendSeries(schedule, now, changes, db) {
  const through = rollingEnd(schedule, now);
  if (schedule.type === "ONE_TIME" || through <= schedule.materializedThrough) return;

  const dates = listFutureDates(schedule, now, addDays(schedule.materializedThrough, 1), through);
  const calls = [];
  for (const date of dates) {
    const call = buildCall(schedule, date, inheritedLink(schedule));
    if (isPlayable(call) && (await findConflict({ userId: schedule.userId, dates: [call], now, excludeScheduleId: schedule.id }, db))) {
      Object.assign(call, { status: "SKIPPED", reason: "SCHEDULE_CONFLICT" });
      if (call.summaryEnabled) Object.assign(call, { summaryStatus: "UNAVAILABLE", summaryReason: "CALL_NOT_HELD" });
    }
    calls.push(call);
  }
  await callRepository.createMany(calls, db);
  await scheduleRepository.update(schedule.id, { materializedThrough: through }, db);
  for (const call of calls) {
    if (!isPlayable(call)) await notifyTimeReview(call, changes);
  }
  if (calls.length > 0) changes.schedule(schedule.id, schedule.status);
}

// Extends every running series of one user, seen from `now`.
export async function extendSeriesOfUser(userId, now) {
  for (const { id } of await scheduleRepository.listOpenSeries(userId)) await extendById(id, userId, now);
}

// Extends the series of all users that are running short of rows.
export async function extendAllSeries() {
  const due = await scheduleRepository.listNeedingCalls({ now: new Date(), leadDays: limits.replenishBelowDays });
  for (const { id, userId } of due) await extendById(id, userId, await clockService.now(userId));
}

const extendById = (id, userId, now) =>
  runChange(userId, now, async (db, changes) => {
    const schedule = await scheduleRepository.findById(id, db);
    if (schedule?.status === "SCHEDULED") await extendSeries(schedule, now, changes, db);
  });
