import { Redis } from "ioredis";
import { env } from "./env.js";
import { logger } from "./logger.js";

const open = [];

function create(name, options) {
  const client = new Redis(env.REDIS_URL, options);
  let failing = false;
  client.on("ready", () => {
    if (failing) logger.info("Redis connection recovered", { client: name });
    failing = false;
  });
  // ioredis reconnects by itself; log once per outage instead of once per attempt.
  client.on("error", (error) => {
    if (!failing) logger.error("Redis connection failed", error, { client: name });
    failing = true;
  });
  open.push(client);
  return client;
}

// Fails at once when Redis is down, so a web request never hangs.
export const createProducerConnection = (name) =>
  create(name, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });

// Waits for Redis to come back. Used by the worker and by subscriptions.
export const createBlockingConnection = (name) => create(name, { maxRetriesPerRequest: null });

export function closeRedis() {
  for (const client of open) client.disconnect();
}
