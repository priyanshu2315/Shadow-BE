import * as callRepository from "../repositories/call.repository.js";
import * as scheduleRepository from "../repositories/schedule.repository.js";
import { AppError } from "../utils/app-error.js";
import { addDays, localDateOf, resolveCallTimes } from "../utils/local-time.js";
import { listRuleDates } from "../utils/recurrence.js";
import * as accessService from "./access.service.js";
import * as outcome from "./call-outcome.service.js";
import { isEditable } from "./call-view.service.js";
import { removeScheduleIfEmpty } from "./call.service.js";
import { runChange } from "./change.service.js";
import * as clockService from "./clock.service.js";
import * as meetingLinkService from "./meeting-link.service.js";
import * as planning from "./schedule-planning.service.js";
import * as scheduleService from "./schedule.service.js";
import * as galleries from "./photo-gallery.service.js";

const getOwned = async (user, id, db) =>
  accessService.requireOwned(user, await scheduleRepository.findById(id, db), "Schedule");

const isOverridden = (call) => call.linkOverridden || call.timeOverridden || call.summaryOverridden;

// ---------- Edit this and future calls ----------

function requireEditable(schedule) {
  if (!["SCHEDULED", "PAUSED"].includes(schedule.status)) {
    throw new AppError(409, "This schedule is closed. Duplicate it to create a new one.", "SCHEDULE_NOT_EDITABLE");
  }
}

// The schedule as it will look after the change.
function applyInput(schedule, input, newLink) {
  const { meetingUrl: _url, fromCallId: _from, overridePolicy: _policy, ...fields } = input;
  const next = { ...schedule, ...fields };

  if (schedule.type === "ONE_TIME") {
    next.linkMode = "SAME_LINK";
    next.weekdays = [];
    next.untilDate = null;
  } else {
    if (input.startDate && input.startDate !== schedule.startDate) {
      throw new AppError(422, "The start date of a series cannot be changed. Edit from a specific call instead.", "START_DATE_LOCKED");
    }
    if (input.weekdays) next.weekdays = [...new Set(input.weekdays)].sort((a, b) => a - b);
    if (next.linkMode === "NEW_LINK_EACH_CALL" && newLink && schedule.linkMode === "NEW_LINK_EACH_CALL") {
      throw new AppError(422, "Each call of this series has its own link. Add the link to the call.", "LINK_PER_CALL");
    }
    if (next.linkMode === "SAME_LINK" && schedule.linkMode === "NEW_LINK_EACH_CALL" && !newLink) {
      throw new AppError(422, "Add the link that all future calls will use.", "LINK_REQUIRED");
    }
  }
  const link = next.linkMode === "SAME_LINK" ? (newLink ?? schedule) : null;
  next.linkCiphertext = link?.linkCiphertext ?? null;
  next.maskedLink = link?.maskedLink ?? null;
  return next;
}

// Works out every row change without saving anything. Used by the preview and by the edit itself.
async function planChange(schedule, input, now, db) {
  requireEditable(schedule);
  const newLink = input.meetingUrl ? meetingLinkService.protect(input.meetingUrl) : null;
  const next = applyInput(schedule, input, newLink);
  await galleries.requireGallery(schedule.userId, next.photoGalleryId, db);

  let from = localDateOf(now, schedule.timezone);
  if (input.fromCallId) {
    const call = await callRepository.findById(input.fromCallId, db);
    if (!call || call.scheduleId !== schedule.id) throw new AppError(404, "Call not found.", "NOT_FOUND");
    if (!isEditable(call, now)) {
      throw new AppError(409, "Choose a call that has not started.", "CALL_NOT_EDITABLE");
    }
    from = call.localDate;
  }
  scheduleService.checkRule(next);
  if (next.untilDate && next.untilDate < from) {
    throw new AppError(422, "The last date must not be before the first changed call.", "UNTIL_BEFORE_START");
  }

  const isOneTime = schedule.type === "ONE_TIME";
  const rows = await callRepository.listFromDate(schedule.id, isOneTime ? schedule.startDate : from, db);
  const open = rows.filter((call) => isEditable(call, now));
  const closedDates = new Set(rows.filter((call) => !isEditable(call, now)).map((call) => call.localDate));
  if (isOneTime && open.length === 0) {
    throw new AppError(409, "This call has already started.", "CALL_NOT_EDITABLE");
  }

  const rolling = planning.rollingEnd(next, now);
  const through = !isOneTime && schedule.materializedThrough > rolling ? schedule.materializedThrough : rolling;
  const dates = planning.listFutureDates(next, now, isOneTime ? next.startDate : from, through);

  const changed = {
    time: ["startTime", "endTime", "timezone", "startDate"].some((key) => next[key] !== schedule[key]),
    link: newLink !== null || next.linkMode !== schedule.linkMode,
    summary: next.summaryEnabled !== schedule.summaryEnabled,
  };

  // A changed clock time must not silently drop today's call because it already passed.
  const first = open[0] && (isOneTime ? next.startDate : open[0].localDate);
  if (first && changed.time && listRuleDates(next, first, first).length > 0) {
    const moved = resolveCallTimes({ localDate: first, ...next });
    if (moved.startAt <= now) throw new AppError(422, "The start time must be in the future.", "START_IN_PAST");
  }

  const replace = input.overridePolicy === "REPLACE";
  const openByDate = new Map(open.map((call) => [isOneTime ? next.startDate : call.localDate, call]));
  const updated = [];
  const added = [];
  const overridden = [];
  let firstLink = next.linkMode === "NEW_LINK_EACH_CALL" && schedule.linkMode === "SAME_LINK";

  for (const date of dates) {
    if (closedDates.has(date.localDate)) continue;
    const row = openByDate.get(date.localDate);
    openByDate.delete(date.localDate);
    let link = planning.inheritedLink(next);
    let linkOverridden = false;
    // Switching to "new link for each call": the first changed call keeps a link of its own.
    if (firstLink && planning.isPlayable(date)) {
      link = newLink ?? schedule;
      linkOverridden = true;
      firstLink = false;
    }
    if (!row) {
      added.push({ ...planning.buildCall(next, date, link), linkOverridden });
      continue;
    }
    if (
      (changed.time && row.timeOverridden) ||
      (changed.link && row.linkOverridden) ||
      (changed.summary && row.summaryOverridden)
    ) {
      overridden.push(row);
    }
    const after = { ...row, meetingName: next.meetingName, photoGalleryId: next.photoGalleryId };
    if (!row.timeOverridden || (replace && changed.time)) Object.assign(after, date, { timeOverridden: false });
    if (changed.link && (!row.linkOverridden || replace)) {
      Object.assign(after, {
        linkCiphertext: link?.linkCiphertext ?? null,
        maskedLink: link?.maskedLink ?? null,
        linkOverridden,
      });
    }
    if (changed.summary && (!row.summaryOverridden || replace)) {
      Object.assign(after, { summaryEnabled: next.summaryEnabled, summaryOverridden: false });
    }
    updated.push({ before: row, after: { ...after, ...planning.describeUpcoming(after) } });
  }

  // Dates that the new rule no longer contains.
  const leftover = [...openByDate.values()];
  overridden.push(...leftover.filter(isOverridden));
  const kept = replace ? [] : leftover.filter(isOverridden);
  const removed = leftover.filter((call) => !kept.includes(call));

  const remaining = [...updated.map((item) => item.after), ...added, ...kept];
  if (!remaining.some(planning.isPlayable)) {
    throw new AppError(422, "This schedule would have no future dates.", "NO_FUTURE_DATES");
  }
  const conflict =
    schedule.status === "PAUSED"
      ? null
      : await planning.findConflict(
          {
            userId: schedule.userId,
            dates: [...remaining, ...planning.listConflictDates(next, now, addDays(through, 1))],
            now,
            excludeScheduleId: schedule.id,
          },
          db,
        );
  const firstDate = dates[0]?.localDate ?? from;
  return { next, firstDate, through, updated, added, removed, overridden, conflict };
}

const toChangeItem = (change, call) => ({
  change,
  callId: change === "ADDED" ? null : call.id,
  localDate: call.localDate,
  startTime: call.startTime,
  endTime: call.endTime,
  timezone: call.timezone,
  hasLink: call.linkCiphertext !== null,
  summaryEnabled: call.summaryEnabled,
  photoGalleryId: call.photoGalleryId,
});

const COMPARED = ["meetingName", "localDate", "startTime", "endTime", "timezone", "maskedLink", "linkCiphertext", "summaryEnabled", "photoGalleryId"];

export async function previewChange(user, id, input) {
  const [schedule, now] = await Promise.all([getOwned(user, id), clockService.now(user.id)]);
  const plan = await planChange(schedule, input, now);
  const calls = [
    ...plan.updated
      .filter(({ before, after }) => COMPARED.some((key) => before[key] !== after[key]))
      .map(({ after }) => toChangeItem("UPDATED", after)),
    ...plan.added.map((call) => toChangeItem("ADDED", call)),
    ...plan.removed.map((call) => toChangeItem("REMOVED", call)),
  ].sort((a, b) => a.localDate.localeCompare(b.localDate));
  return {
    description: scheduleService.describeRule(plan.next, plan.firstDate),
    calls,
    overriddenCalls: plan.overridden.map((call) => toChangeItem("OVERRIDDEN", call)),
    conflict: plan.conflict && { message: planning.conflictError(plan.conflict).message },
  };
}

export async function update(user, id, input) {
  await getOwned(user, id);
  const now = await clockService.now(user.id);
  await runChange(user.id, now, async (db, changes) => {
    const schedule = await getOwned(user, id, db);
    const plan = await planChange(schedule, input, now, db);
    if (plan.overridden.length > 0 && !input.overridePolicy) {
      throw new AppError(
        409,
        `${plan.overridden.length} call(s) have their own settings. Choose to keep or replace them.`,
        "OVERRIDES_EXIST",
      );
    }
    if (plan.conflict) throw planning.conflictError(plan.conflict);

    const { next, updated, added, removed } = plan;
    await callRepository.deleteByIds(removed.map((call) => call.id), db);
    await callRepository.updateSettings(updated.map((item) => item.after), db);
    await callRepository.createMany(added, db);
    await scheduleRepository.update(
      id,
      {
        meetingName: next.meetingName,
        startDate: next.startDate,
        untilDate: next.untilDate,
        weekdays: next.weekdays,
        startTime: next.startTime,
        endTime: next.endTime,
        timezone: next.timezone,
        linkMode: next.linkMode,
        linkCiphertext: next.linkCiphertext,
        maskedLink: next.maskedLink,
        summaryEnabled: next.summaryEnabled,
        photoGalleryId: next.photoGalleryId,
        notifyOnCompletion: next.notifyOnCompletion,
        notifyOnFailure: next.notifyOnFailure,
        rejoinAfterSeconds: next.rejoinAfterSeconds,
        effectiveFrom: plan.firstDate,
        materializedThrough: plan.through,
      },
      db,
    );
    if (schedule.status === "SCHEDULED") {
      await scheduleService.afterCallsSaved([...updated.map((item) => item.after), ...added], now, changes, db);
    }
    await changes.audit({ action: "SCHEDULE_EDITED", scheduleId: id });
    changes.schedule(id, schedule.status);
  });
  return scheduleService.get(user, id);
}

// ---------- Pause, resume, delete ----------

// A running call continues unless the user chooses "Leave now". The response says so.
export async function pause(user, id) {
  await getOwned(user, id);
  const now = await clockService.now(user.id);
  await runChange(user.id, now, async (db, changes) => {
    const schedule = await getOwned(user, id, db);
    if (schedule.status === "PAUSED") return;
    requireEditable(schedule);
    await scheduleRepository.update(id, { status: "PAUSED", pauseReason: "PAUSED_BY_USER" }, db);
    await changes.audit({ action: "SCHEDULE_PAUSED", scheduleId: id });
    changes.schedule(id, "PAUSED");
  });
  return scheduleService.get(user, id);
}

export async function resume(user, id) {
  await getOwned(user, id);
  const now = await clockService.now(user.id);
  await runChange(user.id, now, async (db, changes) => {
    const schedule = await getOwned(user, id, db);
    if (schedule.status === "SCHEDULED") return;
    requireEditable(schedule);
    await scheduleService.requireConnectedBridge(user.id, db);

    // Calls whose start passed during the pause are not replayed.
    await callRepository.skipMissed({ scheduleId: id, now, reason: "SCHEDULE_PAUSED" }, db);
    await callRepository.closeSummariesOfUnheldCalls(id, "CALL_NOT_HELD", db);

    const upcoming = await callRepository.listUpcomingForSchedule(id, now, db);
    const laterDates = planning.listConflictDates(schedule, now, addDays(schedule.materializedThrough, 1));
    const conflict = await planning.findConflict(
      { userId: user.id, dates: [...upcoming, ...laterDates], now, excludeScheduleId: id },
      db,
    );
    if (conflict) throw planning.conflictError(conflict);

    const resumed = await scheduleRepository.update(id, { status: "SCHEDULED", pauseReason: null }, db);
    changes.schedule(id, "SCHEDULED");
    await planning.extendSeries(resumed, now, changes, db);
    await scheduleService.afterCallsSaved(upcoming, now, changes, db);
    await changes.audit({ action: "SCHEDULE_RESUMED", scheduleId: id });
    await outcome.finishScheduleIfDone(id, changes, db);
  });
  return scheduleService.get(user, id);
}

export async function cancel(user, id) {
  await getOwned(user, id);
  const now = await clockService.now(user.id);
  await runChange(user.id, now, async (db, changes) => {
    const schedule = await getOwned(user, id, db);
    if (schedule.status === "CANCELLED") return;
    requireEditable(schedule);
    await callRepository.cancelUpcoming(id, "SCHEDULE_DELETED", db);
    await callRepository.closeSummariesOfUnheldCalls(id, "CALL_NOT_HELD", db);
    await scheduleRepository.update(id, { status: "CANCELLED", pauseReason: null }, db);
    await changes.audit({ action: "SCHEDULE_DELETED", scheduleId: id });
    changes.schedule(id, "CANCELLED");
  });
  return scheduleService.get(user, id);
}

// Deletes past calls with their summaries. A closed schedule disappears together with its last call.
export async function removeHistory(user, id) {
  await getOwned(user, id);
  const now = await clockService.now(user.id);
  return runChange(user.id, now, async (db, changes) => {
    const schedule = await getOwned(user, id, db);
    const isClosed = ["CANCELLED", "FINISHED"].includes(schedule.status);
    const { count } = await callRepository.deleteHistory({ scheduleId: id, startedBy: isClosed ? null : now }, db);
    await changes.audit({ action: "HISTORY_DELETED", scheduleId: id });
    const scheduleRemoved = await removeScheduleIfEmpty(schedule, db);
    changes.schedule(id, scheduleRemoved ? "DELETED" : schedule.status);
    return { deletedCalls: count, scheduleRemoved };
  });
}
