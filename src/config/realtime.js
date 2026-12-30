import { Emitter } from "@socket.io/redis-emitter";
import { logger } from "./logger.js";
import { producerConnection } from "./redis.js";

// The API and the worker both publish through Redis; the API forwards to browsers.
// Live updates are best effort: a failed publish must never fail the work that caused it.
export const realtimeEmitter = new Emitter({
  publish: (channel, message) =>
    producerConnection.publish(channel, message).catch((error) =>
      logger.warn("Live update was not sent", { errorMessage: error.message }),
    ),
});
