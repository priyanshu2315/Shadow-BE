import { limits } from "../config/limits.js";
import * as bridgeConnectionRepository from "../repositories/bridge-connection.repository.js";
import * as callRepository from "../repositories/call.repository.js";
import * as scheduleRepository from "../repositories/schedule.repository.js";
import { AppError } from "../utils/app-error.js";
import { describeWeekdays, formatDate, formatTimeRange } from "../utils/local-time.js";
import * as accessService from "./access.service.js";
import { bridge } from "./bridge.service.js";
import * as outcome from "./call-outcome.service.js";
import { toCallView } from "./call-view.service.js";
import { runChange } from "./change.service.js";
import * as clockService from "./clock.service.js";
import * as meetingLinkService from "./meeting-link.service.js";
import * as planning from "./schedule-planning.service.js";
import * as galleries from "./photo-gallery.service.js";

// ---------- Rules shared by create, preview and edit ----------

export function describeRule(rule, firstDate) {
  const time = formatTimeRange({ localDate: firstDate, ...rule });
  if (rule.type === "ONE_TIME") return `${formatDate(firstDate)}, ${time}`;
  const until = rule.untilDate ? `, until ${formatDate(rule.untilDate)}` : "";
  return `Every ${describeWeekdays(rule.weekdays)}, ${time}, starting ${formatDate(firstDate)}${until}`;
}

export function checkRule(rule) {
  if (rule.endTime <= rule.startTime) {
    throw new AppError(422, "The end time must be later than the start time on the same day.", "END_BEFORE_START");
  }
  if (rule.type !== "RECURRING") return;
  if (rule.weekdays.length === 0) throw new AppError(422, "Choose at least one weekday.", "WEEKDAYS_REQUIRED");
  if (rule.untilDate && rule.untilDate < rule.startDate) {
    throw new AppError(422, "The last date must not be before the start date.", "UNTIL_BEFORE_START");
  }
}

export function checkMedia({ microphone, camera }) {
  for (const [name, wanted] of Object.entries({ microphone, camera })) {
    if (wanted && !bridge.capabilities[name].available) {
      throw new AppError(422, bridge.capabilities[name].reason, "MEDIA_UNAVAILABLE");
    }
  }
}

export async function requireConnectedBridge(userId, db) {
  const connection = await bridgeConnectionRepository.findCurrent(userId, db);
  if (connection?.status !== "CONNECTED") {
    throw new AppError(409, "Connect Bridge before you activate a schedule.", "BRIDGE_NOT_CONNECTED");
  }
}

const toRule = (input) => ({
  type: input.type,
  startDate: input.startDate,
  untilDate: input.type === "RECURRING" ? (input.untilDate ?? null) : null,
  weekdays: input.type === "RECURRING" ? [...new Set(input.weekdays)].sort((a, b) => a - b) : [],
  startTime: input.startTime,
  endTime: input.endTime,
  timezone: input.timezone,
});

// Checks a new rule and returns its future dates, far enough for overlap checks.
function planNewRule(input, now) {
  const rule = toRule(input);
  checkRule(rule);
  const dates = planning.listConflictDates(rule, now, rule.startDate);
  if (!dates.some(planning.isPlayable)) {
    if (rule.type === "RECURRING") {
      throw new AppError(422, "This schedule has no future dates.", "NO_FUTURE_DATES");
    }
    if (dates.length > 0) {
      throw new AppError(422, "This local time does not exist on this date because the clock changes.", "INVALID_LOCAL_TIME");
    }
    throw new AppError(422, "The start time must be in the future.", "START_IN_PAST");
  }
  return { rule, dates };
}

// ---------- Views ----------

const ACTIONS = {
  SCHEDULED: ["EDIT", "PAUSE", "DUPLICATE", "DELETE", "DELETE_HISTORY"],
  PAUSED: ["EDIT", "RESUME", "DUPLICATE", "DELETE", "DELETE_HISTORY"],
  FINISHED: ["DUPLICATE", "DELETE_HISTORY"],
  CANCELLED: ["DUPLICATE", "DELETE_HISTORY"],
};

export async function toScheduleViews(userId, schedules) {
  const [now, connection] = await Promise.all([
    clockService.now(userId),
    bridgeConnectionRepository.findCurrent(userId),
  ]);
  const { next, missingLinks } = await callRepository.summarizeUpcoming(schedules.map((item) => item.id), now);

  return schedules.map((schedule) => {
    const nextCall = next.get(schedule.id);
    const missingLinkCount = missingLinks.get(schedule.id) ?? 0;
    const isOpen = ["SCHEDULED", "PAUSED"].includes(schedule.status);
    const warnings = [];
    if (isOpen && missingLinkCount > 0) warnings.push("LINKS_NEEDED");
    if (isOpen && connection?.status !== "CONNECTED") warnings.push("RECONNECT_BRIDGE");
    return {
      id: schedule.id,
      meetingName: schedule.meetingName,
      type: schedule.type,
      description: describeRule(schedule, schedule.effectiveFrom),
      startDate: schedule.startDate,
      untilDate: schedule.untilDate,
      weekdays: schedule.weekdays,
      startTime: schedule.startTime,
      endTime: schedule.endTime,
      timezone: schedule.timezone,
      linkMode: schedule.linkMode,
      maskedLink: schedule.maskedLink,
      microphone: schedule.microphone,
      camera: schedule.camera,
      photoGalleryId: schedule.photoGalleryId,
      summaryEnabled: schedule.summaryEnabled,
      notifyOnCompletion: schedule.notifyOnCompletion,
      notifyOnFailure: schedule.notifyOnFailure,
      rejoinAfterSeconds: schedule.rejoinAfterSeconds,
      status: schedule.status,
      pauseReason: schedule.pauseReason,
      nextCall: nextCall ? toCallView(nextCall, now) : null,
      missingLinkCount,
      warnings,
      allowedActions: ACTIONS[schedule.status],
      createdAt: schedule.createdAt,
    };
  });
}

const toScheduleView = async (userId, schedule) => (await toScheduleViews(userId, [schedule]))[0];

export async function list(user, filters) {
  const { array, totalCount } = await scheduleRepository.list({ userId: user.id, ...filters });
  return { array: await toScheduleViews(user.id, array), totalCount };
}

export async function get(user, id) {
  const schedule = accessService.requireOwned(user, await scheduleRepository.findById(id), "Schedule");
  const [view, activeCall] = await Promise.all([
    toScheduleView(user.id, schedule),
    callRepository.findActiveForSchedule(id),
  ]);
  return { ...view, activeCallId: activeCall?.id ?? null };
}

// Values for a new, unsaved form. The user must choose a new date and paste the link again.
export async function getDuplicate(user, id) {
  const schedule = accessService.requireOwned(user, await scheduleRepository.findById(id), "Schedule");
  return {
    meetingName: schedule.meetingName,
    type: schedule.type,
    weekdays: schedule.weekdays,
    startTime: schedule.startTime,
    endTime: schedule.endTime,
    timezone: schedule.timezone,
    linkMode: schedule.linkMode,
    microphone: schedule.microphone,
    camera: schedule.camera,
    photoGalleryId: schedule.photoGalleryId,
    summaryEnabled: schedule.summaryEnabled,
    notifyOnCompletion: schedule.notifyOnCompletion,
    notifyOnFailure: schedule.notifyOnFailure,
    rejoinAfterSeconds: schedule.rejoinAfterSeconds,
  };
}

// ---------- Preview and create ----------

export async function preview(user, input) {
  const now = await clockService.now(user.id);
  const { rule, dates } = planNewRule(input, now);
  if (input.meetingUrl) meetingLinkService.protect(input.meetingUrl);

  const shown = dates.slice(0, limits.previewCalls);
  const firstPlayable = dates.find(planning.isPlayable);
  const conflict = await planning.findConflict({ userId: user.id, dates, now });
  const hasLink = (date) =>
    Boolean(input.meetingUrl) && (rule.type === "ONE_TIME" || input.linkMode === "SAME_LINK" || date === firstPlayable);

  return {
    description: describeRule(rule, dates[0].localDate),
    calls: shown.map((date) => ({ ...date, hasLink: hasLink(date) })),
    hasMoreDates: dates.length > shown.length,
    upcomingLinksNeeded: rule.type === "RECURRING" && input.linkMode === "NEW_LINK_EACH_CALL" && dates.length > 1,
    conflict: conflict && {
      message: planning.conflictError(conflict).message,
      scheduleId: conflict.busy.scheduleId,
      meetingName: conflict.busy.meetingName,
      localDate: conflict.busy.localDate,
    },
  };
}

export async function create(user, input) {
  const repeated = await scheduleRepository.findByRequestId(user.id, input.requestId);
  if (repeated) return { schedule: await toScheduleView(user.id, repeated), created: false };

  const now = await clockService.now(user.id);
  checkMedia(input);
  const { rule, dates } = planNewRule(input, now);
  const link = meetingLinkService.protect(input.meetingUrl);
  const linkMode = rule.type === "ONE_TIME" ? "SAME_LINK" : input.linkMode;

  const { schedule, created } = await runChange(user.id, now, async (db, changes) => {
    // The same request may have arrived twice at the same moment.
    const saved = await scheduleRepository.findByRequestId(user.id, input.requestId, db);
    if (saved) return { schedule: saved, created: false };

    await requireConnectedBridge(user.id, db);
    await galleries.requireGallery(user.id, input.photoGalleryId, db);
    const conflict = await planning.findConflict({ userId: user.id, dates, now }, db);
    if (conflict) throw planning.conflictError(conflict);

    const materializedThrough = planning.rollingEnd(rule, now);
    const newSchedule = await scheduleRepository.create(
      {
        ...rule,
        userId: user.id,
        requestId: input.requestId,
        meetingName: input.meetingName,
        linkMode,
        ...(linkMode === "SAME_LINK" && link),
        microphone: input.microphone,
        camera: input.camera,
        photoGalleryId: input.photoGalleryId,
        summaryEnabled: input.summaryEnabled,
        notifyOnCompletion: input.notifyOnCompletion ?? user.notifyOnCompletion,
        notifyOnFailure: input.notifyOnFailure ?? user.notifyOnFailure,
        rejoinAfterSeconds: input.rejoinAfterSeconds,
        materializedThrough,
        effectiveFrom: dates[0].localDate,
        createdAt: now,
      },
      db,
    );

    const firstPlayable = dates.find(planning.isPlayable);
    const calls = dates
      .filter((date) => date.localDate <= materializedThrough)
      .map((date) => {
        if (linkMode === "SAME_LINK") return planning.buildCall(newSchedule, date, link);
        // The first link belongs to the first date only.
        const isFirst = date === firstPlayable;
        return { ...planning.buildCall(newSchedule, date, isFirst ? link : null), linkOverridden: isFirst };
      });
    await callRepository.createMany(calls, db);
    await afterCallsSaved(calls, now, changes, db);
    await changes.audit({ action: "SCHEDULE_CREATED", scheduleId: newSchedule.id });
    changes.schedule(newSchedule.id, newSchedule.status);
    return { schedule: newSchedule, created: true };
  });
  return { schedule: await toScheduleView(user.id, schedule), created };
}

// Alerts that cannot wait for the worker: impossible local times and links needed within a day.
export async function afterCallsSaved(calls, now, changes, db) {
  for (const call of calls) {
    if (!planning.isPlayable(call)) await planning.notifyTimeReview(call, changes);
    const isSoon = call.startAt.getTime() - limits.linkReminderLeadMs <= now.getTime();
    if (call.status === "NEEDS_LINK" && isSoon && !call.linkReminderAt) {
      await callRepository.update(call.id, { linkReminderAt: now }, db);
      await outcome.notifyLinkNeeded(call, changes);
    }
  }
}
