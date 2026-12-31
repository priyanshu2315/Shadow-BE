import * as auditRepository from "../repositories/audit.repository.js";
import * as callRepository from "../repositories/call.repository.js";
import * as scheduleRepository from "../repositories/schedule.repository.js";
import * as transcriptRepository from "../repositories/transcript.repository.js";
import { AppError } from "../utils/app-error.js";
import { resolveCallTimes } from "../utils/local-time.js";
import * as accessService from "./access.service.js";
import { bridge } from "./bridge.service.js";
import * as outcome from "./call-outcome.service.js";
import { isEditable, toCallView } from "./call-view.service.js";
import { runChange } from "./change.service.js";
import * as clockService from "./clock.service.js";
import * as meetingLinkService from "./meeting-link.service.js";
import * as planning from "./schedule-planning.service.js";

const { ACTIVE, UPCOMING } = callRepository;

const getOwned = async (user, id, db) =>
  accessService.requireOwned(user, await callRepository.findWithSchedule(id, db), "Call");

export async function list(user, filters) {
  const now = await clockService.now(user.id);
  const { array, totalCount } = await callRepository.list({ userId: user.id, now, ...filters });
  return { array: array.map((call) => toCallView(call, now)), totalCount };
}

export async function get(user, id) {
  const call = accessService.requireOwned(user, await callRepository.findDetail(id), "Call");
  const [now, activity] = await Promise.all([clockService.now(user.id), auditRepository.listForCall(id)]);
  return { ...toCallView(call, now), connections: call.connections, mentions: call.mentions, activity };
}

// Everything that was said while Shadow was in the call.
export async function getTranscript(user, id) {
  await getOwned(user, id);
  return { parts: await transcriptRepository.list(id) };
}

export async function getLink(user, id) {
  const call = await getOwned(user, id);
  if (!call.linkCiphertext) throw new AppError(404, "This call has no link yet.", "NO_LINK");
  return meetingLinkService.reveal(call.linkCiphertext);
}

export async function update(user, id, input) {
  await getOwned(user, id);
  const now = await clockService.now(user.id);
  // null removes the link of this date; the series link applies again if there is one.
  const newLink = input.meetingUrl ? meetingLinkService.protect(input.meetingUrl) : null;

  const updated = await runChange(user.id, now, async (db, changes) => {
    const call = await getOwned(user, id, db);
    if (!isEditable(call, now)) {
      throw new AppError(409, "Only a call that has not started can be changed.", "CALL_NOT_EDITABLE");
    }
    const { schedule } = call;
    const next = { ...call };

    if (input.meetingUrl !== undefined) {
      const link = newLink ?? planning.inheritedLink(schedule);
      next.linkCiphertext = link?.linkCiphertext ?? null;
      next.maskedLink = link?.maskedLink ?? null;
      next.linkOverridden = newLink !== null;
    }
    if (input.summaryEnabled !== undefined) {
      next.summaryEnabled = input.summaryEnabled;
      next.summaryOverridden = input.summaryEnabled !== schedule.summaryEnabled;
    }
    if (input.startTime !== undefined || input.endTime !== undefined) {
      next.startTime = input.startTime ?? call.startTime;
      next.endTime = input.endTime ?? call.endTime;
      next.timeOverridden = true;
      if (next.endTime <= next.startTime) {
        throw new AppError(422, "The end time must be later than the start time.", "END_BEFORE_START");
      }
      Object.assign(next, resolveCallTimes(next));
      if (!planning.isPlayable(next)) {
        throw new AppError(422, "This local time does not exist on this date because the clock changes.", "INVALID_LOCAL_TIME");
      }
      if (next.startAt <= now) throw new AppError(422, "The start time must be in the future.", "START_IN_PAST");
      const conflict = await planning.findConflict({ userId: user.id, dates: [next], now, excludeCallId: id }, db);
      if (conflict) throw planning.conflictError(conflict);
    }

    Object.assign(next, planning.describeUpcoming(next));
    if (schedule.type === "ONE_TIME") {
      // One date only: the schedule and its call always say the same.
      Object.assign(next, { linkOverridden: false, timeOverridden: false, summaryOverridden: false });
      const { startTime, endTime, linkCiphertext, maskedLink, summaryEnabled } = next;
      await scheduleRepository.update(
        schedule.id,
        { startTime, endTime, linkCiphertext, maskedLink, summaryEnabled },
        db,
      );
    }
    const { schedule: _schedule, ...row } = next;
    await callRepository.updateSettings([row], db);
    await changes.audit({ action: "CALL_EDITED", callId: id, scheduleId: call.scheduleId });
    changes.call(row);
    return row;
  });
  return toCallView(updated, now);
}

export async function skip(user, id) {
  await getOwned(user, id);
  const now = await clockService.now(user.id);
  const skipped = await runChange(user.id, now, async (db, changes) => {
    const call = await getOwned(user, id, db);
    if (!UPCOMING.includes(call.status) || call.startAt <= now) {
      throw new AppError(409, "Only a call that has not started can be skipped.", "CALL_NOT_EDITABLE");
    }
    await changes.audit({ action: "CALL_SKIPPED", callId: id, scheduleId: call.scheduleId });
    return outcome.closeUnheld(call, { status: "SKIPPED", reason: "SKIPPED_BY_USER", silent: true }, changes, db);
  });
  return toCallView(skipped, now);
}

export async function leave(user, id) {
  await getOwned(user, id);
  const now = await clockService.now(user.id);
  const closed = await runChange(user.id, now, async (db, changes) => {
    const call = await getOwned(user, id, db);
    if (!ACTIVE.includes(call.status)) throw new AppError(409, "This call is not running.", "CALL_NOT_ACTIVE");
    await bridge.leave({ call });
    await changes.audit({ action: "CALL_LEFT", callId: id, scheduleId: call.scheduleId });
    return outcome.closeByUser(call, { reason: "USER_LEFT", now }, changes, db);
  });
  return toCallView(closed, now);
}

export async function remove(user, id) {
  await getOwned(user, id);
  const now = await clockService.now(user.id);
  await runChange(user.id, now, async (db, changes) => {
    const call = await getOwned(user, id, db);
    if (ACTIVE.includes(call.status) || UPCOMING.includes(call.status) || call.startAt > now) {
      throw new AppError(409, "Only past calls can be deleted.", "CALL_NOT_PAST");
    }
    await callRepository.deleteByIds([id], db);
    await changes.audit({ action: "CALL_DELETED", callId: id, scheduleId: call.scheduleId });
    await removeScheduleIfEmpty(call.schedule, db);
    changes.schedule(call.scheduleId, call.schedule.status);
  });
}

// A deleted or finished schedule without any calls left has nothing to show.
export async function removeScheduleIfEmpty(schedule, db) {
  if (!["CANCELLED", "FINISHED"].includes(schedule.status)) return false;
  if ((await callRepository.countForSchedule(schedule.id, db)) > 0) return false;
  await scheduleRepository.remove(schedule.id, db);
  return true;
}
