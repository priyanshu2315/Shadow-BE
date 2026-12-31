import { env } from "../config/env.js";
import { limits } from "../config/limits.js";
import * as bridgeConnectionRepository from "../repositories/bridge-connection.repository.js";
import * as callRepository from "../repositories/call.repository.js";
import * as transcriptRepository from "../repositories/transcript.repository.js";
import * as userRepository from "../repositories/user.repository.js";
import { bridge } from "./bridge.service.js";
import * as callEmailService from "./call-email.service.js";
import * as outcome from "./call-outcome.service.js";
import { rejoinTime } from "./call-view.service.js";
import { runChange } from "./change.service.js";
import * as clockService from "./clock.service.js";
import * as meetingLinkService from "./meeting-link.service.js";
import * as realtimeService from "./realtime.service.js";
import { readCredentials } from "./secret.service.js";

// Runs the timed steps of a call. PostgreSQL is checked again at every step, so an
// outdated, repeated or cancelled job changes nothing.

const { ACTIVE, UPCOMING } = callRepository;

const flagConnection = (connection, reason, db) =>
  bridgeConnectionRepository.update(connection.id, { status: "NEEDS_ATTENTION", statusReason: reason }, db);

// ---------- Results reported by Bridge ----------

async function applyBridgeResult(call, result, now, changes, db) {
  const seen = bridge.holdsSessions && { sessionSeenAt: now };
  if (result.state === "ADMITTED") {
    await callRepository.openConnection(call.id, now, db);
    const updated = await callRepository.update(
      call.id,
      { status: "IN_PROGRESS", joinedAt: call.joinedAt ?? now, retryCount: 0, nextRetryAt: null, ...seen },
      db,
    );
    return changes.call(updated);
  }
  if (result.state === "WAITING") {
    const updated = await callRepository.update(call.id, { status: "WAITING_FOR_HOST", nextRetryAt: null, ...seen }, db);
    return changes.call(updated);
  }
  if (result.state === "RETRY" && call.retryCount < limits.maxAutomaticRetries) {
    const nextRetryAt = new Date(now.getTime() + limits.retryDelaysMs[call.retryCount]);
    const updated = await callRepository.update(call.id, { status: "RECONNECTING", nextRetryAt }, db);
    return changes.call(updated);
  }
  const reason = result.reason ?? "CONNECTION_LOST";
  if (outcome.isBridgeProblem(reason)) {
    const connection = await bridgeConnectionRepository.findCurrent(call.userId, db);
    if (connection) await flagConnection(connection, reason, db);
  }
  await outcome.closeAttempt(call, { status: "FAILED", reason, now }, changes, db);
}

const saveBridgeResult = (userId, callId, result, now) =>
  runChange(userId, now, async (db, changes) => {
    const call = await callRepository.findWithSchedule(callId, db);
    // The user may have left, or the call may have ended, while Bridge was answering.
    if (call && ["JOINING", "RECONNECTING"].includes(call.status)) await applyBridgeResult(call, result, now, changes, db);
  });

// ---------- Timed steps ----------

// Decides why a call must not start, or returns null.
function findStartProblem(call, connection, active, now) {
  if (call.schedule.status === "PAUSED") return { status: "SKIPPED", reason: "SCHEDULE_PAUSED", silent: true };
  if (!call.linkCiphertext) return { status: "SKIPPED", reason: "MISSING_LINK" };
  const missed = now.getTime() > call.startAt.getTime() + limits.lateStartGraceMs || now >= call.endAt;
  if (missed) return { status: "SKIPPED", reason: "START_MISSED" };
  if (!env.EXECUTION_ENABLED) return { status: "SKIPPED", reason: "EXECUTION_DISABLED" };
  if (!connection) return { status: "FAILED", reason: "BRIDGE_NOT_CONNECTED" };
  if (connection.status !== "CONNECTED") return { status: "FAILED", reason: connection.statusReason };
  if (active) return { status: "FAILED", reason: "ANOTHER_CALL_ACTIVE" };
  return null;
}

async function start({ id, userId }, now) {
  const claimed = await runChange(userId, now, async (db, changes) => {
    const call = await callRepository.findWithSchedule(id, db);
    if (!call || !UPCOMING.includes(call.status) || now < call.startAt) return null;

    const connection = await bridgeConnectionRepository.findCurrent(call.userId, db);
    let active = await callRepository.findActiveForUser(call.userId, db);
    if (active && active.endAt <= now) {
      // The previous call is over but its own step has not run yet.
      await endActive(await callRepository.findWithSchedule(active.id, db), changes, db);
      active = null;
    }

    const problem = findStartProblem(call, connection, active, now);
    if (problem) {
      await outcome.closeUnheld(call, problem, changes, db);
      return null;
    }
    const joining = await callRepository.update(call.id, { status: "JOINING", joinAttempts: { increment: 1 } }, db);
    changes.call(joining);
    return { call: joining, connection };
  });
  if (claimed) await requestJoin(claimed.call, claimed.connection, now);
}

// The first time this asks to enter; after an admission it returns to the same room.
async function requestJoin(call, connection, now) {
  if (!env.EXECUTION_ENABLED) {
    return saveBridgeResult(call.userId, call.id, { state: "FAILED", reason: "EXECUTION_DISABLED" }, now);
  }
  const credentials = connection && (await readCredentials(connection));
  const enter = call.joinedAt ? bridge.reconnect : bridge.join;
  const user = await userRepository.findById(call.userId);
  const result = credentials
    ? await enter({
        userId: call.userId,
        call,
        credentials,
        meetingUrl: meetingLinkService.reveal(call.linkCiphertext),
        // A live session reports what happens later in the call.
        onEvent: (event) => handleBridgeEvent(call, event, event.at),
        mentionNames: user?.mentionNames ?? [],
        onMention: (now, match) => leaveAfterMention(call, now, match),
        onText: (part) => transcriptRepository.add({ callId: call.id, ...part }),
        onTextSaved: () => realtimeService.publish(call.userId, "transcript.updated", { callId: call.id }),
      })
    : { state: "FAILED", reason: "BRIDGE_NOT_CONNECTED" };
  try {
    await saveBridgeResult(call.userId, call.id, result, result.at ?? now);
  } catch (error) {
    // Nobody may stay in a room that the database knows nothing about.
    await bridge.leave({ call });
    throw error;
  }
}

async function retry({ id, userId }, now) {
  const claimed = await runChange(userId, now, async (db, changes) => {
    const call = await callRepository.findById(id, db);
    if (!call || call.status !== "RECONNECTING" || !call.nextRetryAt || call.nextRetryAt > now || call.endAt <= now) return null;
    // Coming back after a mention is planned, so it does not count as a retry.
    const isPlanned = call.reason === "NAME_MENTIONED";
    const updated = await callRepository.update(
      id,
      {
        nextRetryAt: null,
        reason: null,
        ...(isPlanned
          ? { status: "JOINING" }
          : { retryCount: { increment: 1 }, reconnectAttempts: { increment: 1 } }),
      },
      db,
    );
    changes.call(updated);
    return { call: updated, connection: await bridgeConnectionRepository.findCurrent(userId, db) };
  });
  if (claimed) await requestJoin(claimed.call, claimed.connection, now);
}

// The end of the slot is the latest moment that counts, even if the worker runs late.
async function endActive(call, changes, db) {
  const wasAdmitted = call.joinedAt !== null;
  const result = wasAdmitted
    ? { status: "COMPLETED", reason: "SCHEDULED_END" }
    : { status: "FAILED", reason: call.status === "RECONNECTING" ? "CONNECTION_LOST" : "NEVER_ADMITTED" };
  await bridge.leave({ call });
  // If the worker disappeared, only the time until its last sign of life was connected.
  if (bridge.holdsSessions && call.sessionSeenAt && call.endAt - call.sessionSeenAt > limits.sessionLostMs) {
    await callRepository.closeConnections(call.id, call.sessionSeenAt, db);
  }
  await outcome.closeAttempt(call, { ...result, now: call.endAt }, changes, db);
}

const end = (call, now) =>
  runChange(call.userId, now, async (db, changes) => {
    const current = await callRepository.findWithSchedule(call.id, db);
    if (current && ACTIVE.includes(current.status) && current.endAt <= now) await endActive(current, changes, db);
  });

const remindAboutLink = (call, now) =>
  runChange(call.userId, now, async (db, changes) => {
    const current = await callRepository.findById(call.id, db);
    if (current?.status !== "NEEDS_LINK" || current.linkReminderAt) return;
    await callRepository.update(call.id, { linkReminderAt: now }, db);
    if (now < current.startAt) await outcome.notifyLinkNeeded(current, changes);
  });

// Looks at the Bridge connection shortly before the start, while the user can still fix it.
async function precheck(call, now) {
  const connection = await bridgeConnectionRepository.findCurrent(call.userId);
  let problem = !connection ? "BRIDGE_NOT_CONNECTED" : connection.status === "CONNECTED" ? null : connection.statusReason;
  let foundNow = false;
  if (!problem && env.EXECUTION_ENABLED) {
    const credentials = await readCredentials(connection);
    problem = credentials ? await bridge.checkSession({ userId: call.userId, credentials }) : "BRIDGE_NOT_CONNECTED";
    foundNow = outcome.isBridgeProblem(problem);
  }
  await runChange(call.userId, now, async (db, changes) => {
    const current = await callRepository.findById(call.id, db);
    if (current?.status !== "SCHEDULED" || current.precheckedAt) return;
    await callRepository.update(call.id, { precheckedAt: now }, db);
    if (foundNow) {
      // The owner may have replaced the token while a browser check was running.
      const latest = await bridgeConnectionRepository.findCurrent(call.userId, db);
      if (!latest || latest.secretRef !== connection.secretRef) return;
      await flagConnection(connection, problem, db);
    }
    if (now < current.startAt && outcome.isBridgeProblem(problem)) {
      await outcome.notifyBridgeProblem(current, problem, changes);
    }
  });
}

export async function runStep({ callId, type }, now) {
  const call = await callRepository.findById(callId);
  if (!call) return;
  const steps = {
    START: () => start(call, now),
    RETRY: () => retry(call, now),
    END: () => end(call, now),
    LINK_REMINDER: () => remindAboutLink(call, now),
    PRECHECK: () => precheck(call, now),
  };
  await steps[type]();
}

// Asks Bridge again for a call whose worker stopped in the middle of joining.
export async function resumeJoin(callId, now) {
  const call = await callRepository.findById(callId);
  const isOpen = call?.status === "JOINING" || (call?.status === "RECONNECTING" && !call.nextRetryAt);
  if (!isOpen) return;
  if (now >= call.endAt) return end(call, now);
  await requestJoin(call, await bridgeConnectionRepository.findCurrent(call.userId), now);
}

// ---------- Events during a call ----------

const EVENTS = {
  ADMIT: { from: ["WAITING_FOR_HOST"], result: { state: "ADMITTED" } },
  DENY: { from: ["WAITING_FOR_HOST"], result: { state: "FAILED", reason: "ADMISSION_DENIED" } },
  HOST_END: { from: ["IN_PROGRESS"], close: { status: "COMPLETED", reason: "HOST_ENDED" } },
  REMOVE: { from: ["IN_PROGRESS"], close: { status: "FAILED", reason: "REMOVED_BY_HOST" } },
  NETWORK_DROP: { from: ["IN_PROGRESS"] },
  // Reported only by a live session:
  LOST: { from: ["WAITING_FOR_HOST", "IN_PROGRESS"] },
  STOP: { from: ["WAITING_FOR_HOST", "IN_PROGRESS"], close: { status: "FAILED" } },
};

// Returns false when the event does not fit the current state of the call.
export function handleBridgeEvent(call, { event, reason, recoverOnAttempt = null }, now) {
  const { from, result, close } = EVENTS[event];
  return runChange(call.userId, now, async (db, changes) => {
    const current = await callRepository.findWithSchedule(call.id, db);
    if (!current || !from.includes(current.status)) return false;
    if (result) {
      await applyBridgeResult(current, result, now, changes, db);
    } else if (close) {
      if (outcome.isBridgeProblem(reason)) {
        const connection = await bridgeConnectionRepository.findCurrent(current.userId, db);
        if (connection) await flagConnection(connection, reason, db);
      }
      await outcome.closeAttempt(current, { reason, ...close, now }, changes, db);
    } else {
      // A drop while waiting keeps its count, so nobody asks for admission again and again.
      const retryCount = current.status === "IN_PROGRESS" ? 0 : current.retryCount;
      await callRepository.closeConnections(current.id, now, db);
      await callRepository.update(current.id, { simulatedRecovery: recoverOnAttempt, retryCount }, db);
      await applyBridgeResult({ ...current, retryCount }, { state: "RETRY" }, now, changes, db);
    }
    return true;
  });
}

// Somebody said the name of the user: Shadow leaves, tells the user and joins again later. This
// happens every time. `match` says which name it was. Returns false when the call was not running.
async function leaveAfterMention(call, now, match) {
  const left = await runChange(call.userId, now, async (db, changes) => {
    const current = await callRepository.findWithSchedule(call.id, db);
    if (current?.status !== "IN_PROGRESS") return null;
    await bridge.leave({ call: current });
    await callRepository.closeConnections(current.id, now, db);
    const nextRetryAt = new Date(now.getTime() + current.schedule.rejoinAfterSeconds * 1000);
    const updated = await callRepository.update(
      current.id,
      { status: "RECONNECTING", reason: "NAME_MENTIONED", retryCount: 0, nextRetryAt },
      db,
    );
    await callRepository.addMention({ callId: current.id, heardAt: now, ...match }, db);
    changes.call(updated);
    await outcome.notifyMention(updated, { now, match, rejoinAt: rejoinTime(updated) }, changes);
    return updated;
  });
  if (!left) return false;
  await callEmailService.queueMention(left.id, rejoinTime(left));
  return true;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A step from the queue. Redis and this computer may differ by some milliseconds,
// and a call must never start early, so a slightly early job waits.
export async function runQueuedStep({ callId, type, dueAt }) {
  const call = await callRepository.findById(callId);
  if (!call) return;
  let now = await clockService.now(call.userId);
  const early = Date.parse(dueAt) - now.getTime();
  if (early > limits.planWindowMs) return;
  if (early > 0) {
    await sleep(early);
    now = await clockService.now(call.userId);
  }
  await runStep({ callId, type }, now);
}
