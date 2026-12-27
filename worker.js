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
import { runCallStep } from "./src/workers/call.worker.js";
import { runMaintenance, runTick } from "./src/workers/maintenance.worker.js";
import { runSimulationJob } from "./src/workers/simulation.worker.js";
import { generateSummary } from "./src/workers/summary.worker.js";

await checkDatabase();
await checkDatabaseMode();

const handlers = {
  tick: runTick,
  maintenance: runMaintenance,
  "call-step": runCallStep,
  "auth-email": sendAuthEmail,
  ...(env.BRIDGE_MODE === "simulation" && { summary: generateSummary, simulation: runSimulationJob }),
};

const worker = new Worker(QUEUE_NAME, (job) => handlers[job.name](job), {
  connection: createBlockingConnection("worker"),
  concurrency: limits.workerConcurrency,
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
const queue = await waitForQueue();
await queue.upsertJobScheduler(
  "tick",
  { every: limits.tickEveryMs },
  { name: "tick" },
);
await queue.upsertJobScheduler(
  "maintenance",
  { every: limits.maintenanceEveryMs },
  { name: "maintenance" },
);
if (env.BRIDGE_MODE === "simulation") await resumeSimulationJobs();
logger.info("Worker is running", {
  bridgeMode: env.BRIDGE_MODE,
  executionEnabled: env.EXECUTION_ENABLED,
});

// Leaves live rooms and finishes running jobs before exiting. The next worker continues open calls.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    setTimeout(() => process.exit(1), 25_000).unref();
    await bridge.shutdown();
    await worker.close();
    process.exit(0);
  });
}
