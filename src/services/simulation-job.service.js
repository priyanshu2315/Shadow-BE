import { limits } from "../config/limits.js";
import { logger } from "../config/logger.js";
import * as auditRepository from "../repositories/audit.repository.js";
import * as bridgeConnectionRepository from "../repositories/bridge-connection.repository.js";
import * as callRepository from "../repositories/call.repository.js";
import * as notificationRepository from "../repositories/notification.repository.js";
import * as scheduleRepository from "../repositories/schedule.repository.js";
import * as simulationRepository from "../repositories/simulation.repository.js";
import * as userRepository from "../repositories/user.repository.js";
import { runStep } from "./call-execution.service.js";
import { runChange } from "./change.service.js";
import * as clockService from "./clock.service.js";
import * as planning from "./schedule-planning.service.js";
import * as queueService from "./queue.service.js";
import * as realtimeService from "./realtime.service.js";
import * as secretService from "./secret.service.js";
import { seedDemo } from "./simulation-seed.service.js";
import * as summaryService from "./summary.service.js";

// Moves the demo clock step by step, so every call starts and ends at its exact time.
// Stopping halfway is safe: running it again continues from the last saved step.
export async function moveClock(userId, target) {
  await planning.extendSeriesOfUser(userId, target);
  const { linkReminderLeadMs, precheckLeadMs } = limits;
  let previous;
  for (;;) {
    const step = await callRepository.findNextStep({ userId, until: target, linkReminderLeadMs, precheckLeadMs });
    if (!step) break;
    const key = `${step.type}:${step.callId}:${step.dueAt.getTime()}`;
    if (key === previous) throw new Error(`Step did not complete: ${step.type}`);
    previous = key;
    const current = await clockService.now(userId);
    const now = step.dueAt > current ? step.dueAt : current;
    await clockService.set(userId, now);
    await runStep(step, now);
  }
  await clockService.set(userId, target);
  for (const { id } of await callRepository.listPendingSummaries(userId)) await summaryService.generate(id);
}

async function reset(userId) {
  const connection = await bridgeConnectionRepository.findCurrent(userId);
  if (connection?.secretRef) await secretService.remove(connection.secretRef);
  await runChange(userId, new Date(), async (db) => {
    await scheduleRepository.deleteAllForUser(userId, db);
    await notificationRepository.deleteAllForUser(userId, db);
    await auditRepository.deleteAllForUser(userId, db);
    await bridgeConnectionRepository.deleteAllForUser(userId, db);
    await simulationRepository.update(
      userId,
      {
        clockOffsetMs: 0n,
        admission: "AUTO",
        loginState: "VALID",
        linkState: "VALID",
        mediaConfirmed: true,
        captionsAvailable: true,
        summaryOutcome: "SUCCESS",
      },
      db,
    );
  });
}

export async function run(userId) {
  const state = await simulationRepository.find(userId);
  if (state?.jobStatus !== "RUNNING") return;
  let jobStatus = "IDLE";
  try {
    if (state.jobKind === "ADVANCE") {
      await moveClock(userId, state.jobTargetAt);
    } else {
      await reset(userId);
      if (state.jobKind === "RESET_WITH_DEMO") await seedDemo(await userRepository.findById(userId), moveClock);
    }
  } catch (error) {
    // The state never stays RUNNING after an error.
    jobStatus = "FAILED";
    logger.error("Simulation job failed", error, { kind: state.jobKind });
  }
  await simulationRepository.update(userId, { jobStatus });
  realtimeService.publish(userId, "simulation.updated", { status: jobStatus, kind: state.jobKind });
}

// One queue entry per request, so a restarted worker never runs the same request twice in parallel.
export const queueJob = ({ userId, jobStartedAt }) =>
  queueService.enqueue("simulation", { userId }, { jobId: `simulation-${userId}-${jobStartedAt.getTime()}` });

export const listInterrupted = () => simulationRepository.listRunningJobs();
