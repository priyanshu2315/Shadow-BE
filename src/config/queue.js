import { once } from "node:events";
import { Queue } from "bullmq";
import { env } from "./env.js";
import { logger } from "./logger.js";
import { producerConnection as connection } from "./redis.js";

// Separate names, so a simulated and a live worker can share one Redis.
export const QUEUE_NAME = env.BRIDGE_MODE === "live" ? "shadow-live" : "shadow";

export const queueConnected = () => connection.status === "ready";
let opening;

async function open() {
  const queue = new Queue(QUEUE_NAME, {
    connection,
    // Nobody reads the event history of BullMQ, so it takes no space. The default is 10,000 events.
    streams: { events: { maxLen: 10 } },
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 2000 },
      // PostgreSQL holds the history, so finished jobs are removed.
      removeOnComplete: true,
      removeOnFail: true,
    },
  });
  queue.on("error", (error) => logger.warn("Queue error", { errorMessage: error.message }));
  await queue.waitUntilReady();
  return queue;
}

// BullMQ needs a working connection when the queue object is created, so it is created on
// first use. Fails at once while Redis is down and works again as soon as Redis is back.
export async function getQueue() {
  if (connection.status !== "ready") throw new Error("Redis is not connected");
  opening ??= open().catch((error) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

// For the worker, which has nothing to do without Redis.
export async function waitForQueue() {
  if (connection.status !== "ready") await once(connection, "ready");
  return getQueue();
}
