import { logger } from "../config/logger.js";
import { getQueue } from "../config/queue.js";

// Returns false when the queue is down. Saved records stay valid and the worker picks them up later.
export async function enqueue(name, data, options) {
  try {
    const queue = await getQueue();
    await queue.add(name, data, options);
    return true;
  } catch (error) {
    logger.warn("Job was not queued", { job: name, errorMessage: error.message });
    return false;
  }
}
