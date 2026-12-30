import { Redis } from "ioredis";
import { env } from "./env.js";
import { limits } from "./limits.js";
import { logger } from "./logger.js";

const open = [];

function create(name, options) {
  const client = new Redis(env.REDIS_URL, {
    // Notices a dead connection without sending Redis commands.
    keepAlive: 30_000,
    // Slows down during an outage, because attempts can count as requests too.
    retryStrategy: (attempt) => Math.min(attempt * 500, limits.redisReconnectMaxMs),
    ...options,
  });
  let failing = false;
  let closedBeforeReady = 0;
  client.on("ready", () => {
    closedBeforeReady = 0;
    if (failing) logger.info("Redis connection recovered", { client: name });
    failing = false;
  });
  // ioredis reconnects by itself; log once per outage instead of once per attempt.
  client.on("error", (error) => {
    if (!failing) logger.error("Redis connection failed", error, { client: name });
    failing = true;
  });
  // A hosted server that has reached its limit closes every new connection without an error.
  client.on("close", () => {
    closedBeforeReady += 1;
    if (failing || closedBeforeReady < 3) return;
    logger.error("Redis keeps closing the connection", new Error("Check the address, the password and the monthly command limit"), { client: name });
    failing = true;
  });
  open.push(client);
  return client;
}

// The one connection of this process for adding jobs and sending live updates.
// Fails at once when Redis is down, so a web request never hangs.
export const producerConnection = create("producer", { enableOfflineQueue: false, maxRetriesPerRequest: 1 });

// Waits for Redis to come back. Used by the worker and by subscriptions.
export const createBlockingConnection = (name) => create(name, { maxRetriesPerRequest: null });

export function closeRedis() {
  for (const client of open) client.disconnect();
}
