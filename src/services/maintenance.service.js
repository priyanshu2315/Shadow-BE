import { limits } from "../config/limits.js";
import { queueConnected } from "../config/queue.js";
import * as authTokenRepository from "../repositories/auth-token.repository.js";
import * as callRepository from "../repositories/call.repository.js";
import * as sessionRepository from "../repositories/session.repository.js";
import { bridge } from "./bridge.service.js";
import { handleBridgeEvent, resumeJoin } from "./call-execution.service.js";
import * as clockService from "./clock.service.js";
import * as planning from "./schedule-planning.service.js";
import * as queueService from "./queue.service.js";
import * as simulationJobService from "./simulation-job.service.js";
import * as workerHealthService from "./worker-health.service.js";

const MAX_STEPS_PER_TICK = 500;

// Runs every few seconds: looks up what is due in PostgreSQL and queues it at its exact time.
// After an outage the next run finds everything that is still open.
export async function planDueSteps() {
  // Without Redis nothing joins calls, so the worker does not count as working.
  if (queueConnected()) await workerHealthService.reportAlive();
  const steps = await callRepository.listDueSteps({
    now: new Date(),
    windowMs: limits.planWindowMs,
    linkReminderLeadMs: limits.linkReminderLeadMs,
    precheckLeadMs: limits.precheckLeadMs,
    limit: MAX_STEPS_PER_TICK,
  });
  await Promise.all(
    steps.map(({ callId, type, dueAt, delayMs }) =>
      queueService.enqueue(
        "call-step",
        { callId, type, dueAt },
        // The same step is queued only once, however often it is found.
        { jobId: `${type}-${callId}-${dueAt.getTime()}`, delay: Math.ceil(delayMs) },
      ),
    ),
  );
}

export async function runMaintenance() {
  const now = new Date();
  await planning.extendAllSeries();
  await callRepository.resetStaleSummaries(new Date(now.getTime() - limits.staleSummaryMs));
  for (const { id } of await callRepository.listPendingSummaries()) {
    await queueService.enqueue("summary", { callId: id });
  }
  await Promise.all([sessionRepository.deleteExpired(now), authTokenRepository.deleteExpired(now)]);
}

// Continues joins that stopped in the middle.
export async function resumeStaleJoins() {
  const stale = await callRepository.claimStaleJoins(new Date(Date.now() - limits.staleJoinMs));
  for (const { id, userId } of stale) await resumeJoin(id, await clockService.now(userId));
}

// Finds live calls whose worker disappeared. They count as disconnected since the last sign of life.
export async function recoverLostSessions() {
  if (!bridge.holdsSessions) return;
  for (const call of await callRepository.listLostSessions(new Date(Date.now() - limits.sessionLostMs))) {
    await handleBridgeEvent(call, { event: "LOST" }, call.sessionSeenAt);
  }
}

export async function resumeSimulationJobs() {
  for (const state of await simulationJobService.listInterrupted()) await simulationJobService.queueJob(state);
}
