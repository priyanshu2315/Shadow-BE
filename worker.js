import { Worker } from "bullmq";
import { checkDatabase } from "./src/config/database.js";
import { env } from "./src/config/env.js";
import { limits } from "./src/config/limits.js";
import { logger } from "./src/config/logger.js";
import { QUEUE_NAME, waitForQueue } from "./src/config/queue.js";
import { createBlockingConnection } from "./src/config/redis.js";
import { bridge } from "./src/services/bridge.service.js";
import { checkDatabaseMode } from "./src/services/deployment.service.js";
import { resumeSimulationJobs } from "./src/services/maintenance.service.js";
import { sendAuthEmail } from "./src/workers/auth-email.worker.js";
import { sendMentionEmail, sendResultEmail } from "./src/workers/call-email.worker.js";
import { runCallStep } from "./src/workers/call.worker.js";
import { runMaintenance, runTick } from "./src/workers/maintenance.worker.js";
import { runSimulationJob } from "./src/workers/simulation.worker.js";
import { generateSummary } from "./src/workers/summary.worker.js";

await checkDatabase();
await checkDatabaseMode();

const handlers = {
  "call-step": runCallStep,
  "auth-email": sendAuthEmail,
  "mention-email": sendMentionEmail,
  "result-email": sendResultEmail,
  summary: generateSummary,
  ...(env.BRIDGE_MODE === "simulation" && { simulation: runSimulationJob }),
};

const queue = await waitForQueue();
// Earlier versions kept these two timers in Redis.
for (const name of ["tick", "maintenance"]) await queue.removeJobScheduler(name);

// A job without a handler is a leftover of an earlier version and is dropped.
const worker = new Worker(QUEUE_NAME, (job) => handlers[job.name]?.(job), {
  connection: createBlockingConnection("worker"),
  concurrency: limits.workerConcurrency,
  drainDelay: limits.queueWaitMs / 1000,
  stalledInterval: limits.stalledJobsEveryMs,
});
worker.on("failed", (job, error) =>
  logger.error("Job failed", error, {
    job: job?.name,
    attempt: job?.attemptsMade,
  }),
);
worker.on("error", (error) =>
  logger.warn("Worker error", { errorMessage: error.message }),
);

await worker.waitUntilReady();
const timers = [
  repeat("tick", limits.tickEveryMs, runTick),
  repeat("maintenance", limits.maintenanceEveryMs, runMaintenance),
];
if (env.BRIDGE_MODE === "simulation") await resumeSimulationJobs();
logger.info("Worker is running", {
  bridgeMode: env.BRIDGE_MODE,
  executionEnabled: env.EXECUTION_ENABLED,
});

// Runs at once and then at every interval. A timer of this process, because a timer in Redis costs
// commands all day long. A slow run does not hold up the next one.
function repeat(name, everyMs, work) {
  const run = async () => {
    try {
      await work();
    } catch (error) {
      logger.error("Timed work failed", error, { name });
    }
  };
  run();
  return setInterval(run, everyMs);
}

// Leaves live rooms and finishes running jobs before exiting. The next worker continues open calls.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    setTimeout(() => process.exit(1), 25_000).unref();
    timers.forEach(clearInterval);
    await bridge.shutdown();
    await worker.close();
    process.exit(0);
  });
}
