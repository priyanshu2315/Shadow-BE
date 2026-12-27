import { Emitter } from "@socket.io/redis-emitter";
import { logger } from "./logger.js";
import { createProducerConnection } from "./redis.js";

const connection = createProducerConnection("realtime");

// The API and the worker both publish through Redis; the API forwards to browsers.
// Live updates are best effort: a failed publish must never fail the work that caused it.
export const realtimeEmitter = new Emitter({
  publish: (channel, message) =>
    connection.publish(channel, message).catch((error) =>
      logger.warn("Live update was not sent", { errorMessage: error.message }),
    ),
});
