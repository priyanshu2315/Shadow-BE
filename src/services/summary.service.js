import { logger } from "../config/logger.js";
import * as callRepository from "../repositories/call.repository.js";
import * as notificationRepository from "../repositories/notification.repository.js";
import * as simulationRepository from "../repositories/simulation.repository.js";
import * as summaryRepository from "../repositories/summary.repository.js";
import { AppError } from "../utils/app-error.js";
import { formatDate } from "../utils/local-time.js";
import * as accessService from "./access.service.js";
import { reasonLabel } from "./call-view.service.js";
import * as clockService from "./clock.service.js";
import * as queueService from "./queue.service.js";
import * as realtimeService from "./realtime.service.js";
import * as summarySimulation from "./summary-simulation.service.js";

const UNASSIGNED = "Unassigned";
const NO_DEADLINE = "No deadline stated";

// ---------- For the owner ----------

export const list = (user, filters) => summaryRepository.list({ userId: user.id, ...filters });

const getOwnedCall = async (user, callId) =>
  accessService.requireOwned(user, await callRepository.findById(callId), "Call");

export async function get(user, callId) {
  const call = await getOwnedCall(user, callId);
  const summary = call.summaryStatus === "READY" ? await summaryRepository.findByCallId(callId) : null;
  return {
    callId,
    status: call.summaryStatus,
    reason: call.summaryReason,
    reasonLabel: reasonLabel(call.summaryReason),
    canRetry: call.summaryStatus === "FAILED",
    call: {
      id: call.id,
      scheduleId: call.scheduleId,
      meetingName: call.meetingName,
      localDate: call.localDate,
      startTime: call.startTime,
      endTime: call.endTime,
      timezone: call.timezone,
    },
    content: summary && {
      overview: summary.overview,
      discussionPoints: summary.discussionPoints,
      decisions: summary.decisions,
      actionItems: summary.actionItems,
      mentions: summary.mentions,
      isPartial: summary.isPartial,
      isSimulated: summary.source === "SIMULATION",
      createdAt: summary.createdAt,
    },
  };
}

// Never joins the meeting again; it only repeats the text processing.
export async function retry(user, callId) {
  await getOwnedCall(user, callId);
  if (!(await callRepository.setSummaryStatus(callId, "FAILED", "PENDING"))) {
    throw new AppError(409, "Only a failed summary can be tried again.", "SUMMARY_NOT_FAILED");
  }
  // If the queue is down, the worker finds the pending summary when it recovers.
  await queueService.enqueue("summary", { callId });
  realtimeService.publish(user.id, "summary.updated", { callId, status: "PENDING" });
  return { callId, status: "PENDING" };
}

export async function remove(user, callId) {
  const call = await getOwnedCall(user, callId);
  if (call.summaryStatus !== "READY") throw new AppError(404, "Summary not found.", "NOT_FOUND");
  await summaryRepository.removeForCall(callId, "DELETED_BY_USER");
  realtimeService.publish(user.id, "summary.updated", { callId, status: "UNAVAILABLE" });
}

// ---------- For the worker ----------

async function notifyOwner(call, notification) {
  const created = await notificationRepository.createOnce({
    userId: call.userId,
    callId: call.id,
    scheduleId: call.scheduleId,
    createdAt: await clockService.now(call.userId),
    ...notification,
  });
  if (created) realtimeService.publish(call.userId, "notification.created", created);
}

const nameAndDate = (call) => `“${call.meetingName}” on ${formatDate(call.localDate)}`;

// Partial means that the assistant was not connected for the whole call.
function isPartial(call, connections) {
  const TOLERANCE_MS = 60_000;
  const joinedLate = call.joinedAt - call.startAt > TOLERANCE_MS;
  const leftEarly = call.reason !== "HOST_ENDED" && call.endAt - call.leftAt > TOLERANCE_MS;
  return connections.length > 1 || joinedLate || leftEarly;
}

export async function generate(callId) {
  const call = await callRepository.claimSummary(callId);
  if (!call) return;
  realtimeService.publish(call.userId, "summary.updated", { callId, status: "GENERATING" });
  try {
    const [settings, connections, createdAt] = await Promise.all([
      simulationRepository.find(call.userId),
      callRepository.listConnections(callId),
      clockService.now(call.userId),
    ]);
    if (settings.summaryOutcome === "FAIL") throw new AppError(502, "Simulated summary failure", "SIMULATED_FAILURE");

    const text = summarySimulation.summarize(call);
    const saved = await summaryRepository.saveReady({
      callId,
      userId: call.userId,
      ...text,
      actionItems: text.actionItems.map((item) => ({
        text: item.text,
        owner: item.owner ?? UNASSIGNED,
        dueDate: item.dueDate ?? NO_DEADLINE,
      })),
      isPartial: isPartial(call, connections),
      createdAt,
    });
    if (!saved) return;
    realtimeService.publish(call.userId, "summary.updated", { callId, status: "READY" });
    await notifyOwner(call, {
      type: "SUMMARY_READY",
      title: "Summary ready",
      body: `The summary of ${nameAndDate(call)} is ready.`,
      action: "VIEW_SUMMARY",
      dedupeKey: `summary-ready:${callId}`,
    });
  } catch (error) {
    // The call result stays as it is; only the summary failed.
    logger.error("Summary failed", error, { callId });
    await callRepository.setSummaryStatus(callId, "GENERATING", "FAILED", "PROCESSING_FAILED");
    realtimeService.publish(call.userId, "summary.updated", { callId, status: "FAILED" });
    await notifyOwner(call, {
      type: "SUMMARY_FAILED",
      title: "Summary failed",
      body: `The summary of ${nameAndDate(call)} could not be created. You can try again.`,
      action: "RETRY_SUMMARY",
      dedupeKey: `summary-failed:${callId}`,
    });
  }
}
