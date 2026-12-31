import * as callRepository from "../repositories/call.repository.js";
import * as scheduleRepository from "../repositories/schedule.repository.js";
import { limits } from "../config/limits.js";
import { formatClockTime, formatDate, formatTimeRange } from "../utils/local-time.js";
import { bridge } from "./bridge.service.js";
import { describeMatch, reasonLabel } from "./call-view.service.js";

// Records how a call ended. Every way of ending a call uses these functions.

const when = (call) => `${formatDate(call.localDate)}, ${formatTimeRange(call)}`;

// Problems only the user can fix. They are reported even when failure alerts are off.
const BRIDGE_PROBLEMS = ["LOGIN_EXPIRED", "VERIFICATION_REQUIRED", "INVALID_CREDENTIALS", "BRIDGE_NOT_CONNECTED"];
export const isBridgeProblem = (reason) => BRIDGE_PROBLEMS.includes(reason);

export const notifyBridgeProblem = (call, reason, changes) =>
  changes.notify({
    type: "BRIDGE_ATTENTION",
    title: "Reconnect Bridge",
    body: `${reasonLabel(reason)}. “${call.meetingName}” (${when(call)}) needs a working Bridge connection.`,
    action: "RECONNECT_BRIDGE",
    callId: call.id,
    scheduleId: call.scheduleId,
    // Shared by the early check and the start, so one call causes one alert.
    dedupeKey: `bridge:${call.id}`,
  });

export const notifyLinkNeeded = (call, changes) =>
  changes.notify({
    type: "LINK_NEEDED",
    title: "Add a meeting link",
    body: `“${call.meetingName}” on ${when(call)} has no link yet.`,
    action: "ADD_LINK",
    callId: call.id,
    scheduleId: call.scheduleId,
    dedupeKey: `link-needed:${call.id}`,
  });

// Repeats only the name, not the sentence, because alerts can be visible to others.
export const notifyMention = (call, { now, match, rejoinAt }, changes) =>
  changes.notify({
    type: "NAME_MENTIONED",
    title: "Somebody said your name, Shadow left",
    body: `${describeMatch(match)} Join “${call.meetingName}” if you are needed. ${
      rejoinAt ? `Shadow joins again at ${formatClockTime(rejoinAt, call.timezone)}.` : "It ends before Shadow would join again."
    }`,
    action: "JOIN_CALL",
    callId: call.id,
    scheduleId: call.scheduleId,
    dedupeKey: `mention:${call.id}:${now.getTime()}`,
  });

// Tells the user in Shadow and by email.
async function reportResult(call, schedule, changes) {
  const isWanted =
    call.status === "COMPLETED"
      ? schedule.notifyOnCompletion
      : schedule.notifyOnFailure || call.reason === "MISSING_LINK" || isBridgeProblem(call.reason);
  if (!isWanted) return;
  changes.emailResult(call.id);
  if (isBridgeProblem(call.reason)) return notifyBridgeProblem(call, call.reason, changes);

  const base = { callId: call.id, scheduleId: call.scheduleId, action: "VIEW_CALL", dedupeKey: `result:${call.id}` };
  if (call.status === "COMPLETED") {
    return changes.notify({
      ...base,
      type: "CALL_COMPLETED",
      title: "Call completed",
      body: `“${call.meetingName}” on ${when(call)}: ${reasonLabel(call.reason)}.`,
    });
  }
  return changes.notify({
    ...base,
    type: call.status === "FAILED" ? "CALL_FAILED" : "CALL_SKIPPED",
    title: call.status === "FAILED" ? "Call failed" : "Call skipped",
    body: `“${call.meetingName}” on ${when(call)}: ${reasonLabel(call.reason)}.`,
  });
}

// A schedule is finished when no date is left and none can be added.
export async function finishScheduleIfDone(scheduleId, changes, db) {
  const schedule = await scheduleRepository.findById(scheduleId, db);
  if (!schedule || !["SCHEDULED", "PAUSED"].includes(schedule.status)) return;
  const hasAllRows =
    schedule.type === "ONE_TIME" || (schedule.untilDate !== null && schedule.materializedThrough >= schedule.untilDate);
  if (!hasAllRows || (await callRepository.countUnfinished(scheduleId, db)) > 0) return;
  await scheduleRepository.update(scheduleId, { status: "FINISHED", pauseReason: null }, db);
  changes.schedule(scheduleId, "FINISHED");
}

// Ends a call that never reached the room (skipped, or stopped before joining).
export async function closeUnheld(call, { status, reason, silent = false }, changes, db) {
  const closed = await callRepository.update(
    call.id,
    {
      status,
      reason,
      nextRetryAt: null,
      ...(call.summaryEnabled && { summaryStatus: "UNAVAILABLE", summaryReason: "CALL_NOT_HELD" }),
    },
    db,
  );
  changes.call(closed);
  if (!silent) await reportResult(closed, call.schedule, changes);
  await finishScheduleIfDone(call.scheduleId, changes, db);
  return closed;
}

// Ends a call after an attempt to join. Connected time counts confirmed intervals only.
export async function closeAttempt(call, { status, reason, now, silent = false }, changes, db) {
  const saved = await callRepository.listConnections(call.id, db);
  const connections = saved.map((item) => ({ ...item, disconnectedAt: item.disconnectedAt ?? now }));
  await callRepository.closeConnections(call.id, now, db);

  const wasAdmitted = connections.length > 0;
  const connectedMs = connections.reduce((total, item) => total + (item.disconnectedAt - item.connectedAt), 0);
  const connectedSeconds = wasAdmitted ? Math.round(connectedMs / 1000) : null;

  let summary = {};
  if (call.summaryEnabled) {
    const problem = !wasAdmitted
      ? "NOT_ADMITTED"
      : !(await bridge.hasCaptions(call.userId, db))
        ? "NO_CAPTIONS"
        : connectedSeconds < limits.minimumSummarySeconds
          ? "INSUFFICIENT_CONTENT"
          : null;
    summary = problem
      ? { summaryStatus: "UNAVAILABLE", summaryReason: problem }
      : { summaryStatus: "PENDING", summaryReason: null };
    if (!problem) changes.summarize(call.id);
  }

  const closed = await callRepository.update(
    call.id,
    {
      status,
      reason,
      nextRetryAt: null,
      connectedSeconds,
      leftAt: wasAdmitted ? connections.at(-1).disconnectedAt : null,
      ...summary,
    },
    db,
  );
  changes.call(closed);
  if (!silent) await reportResult(closed, call.schedule, changes);
  await finishScheduleIfDone(call.scheduleId, changes, db);
  return closed;
}

// Ends a running call because of something the user did. Failure is not the right word here.
export async function closeByUser(call, { reason, now }, changes, db) {
  const connections = await callRepository.listConnections(call.id, db);
  const status = connections.length > 0 ? "COMPLETED" : "CANCELLED";
  return closeAttempt(call, { status, reason, now, silent: true }, changes, db);
}
