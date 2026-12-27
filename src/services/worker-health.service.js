import { limits } from "../config/limits.js";
import * as workerHeartbeatRepository from "../repositories/worker-heartbeat.repository.js";

export const reportAlive = () => workerHeartbeatRepository.save(new Date());

// DEGRADED means: schedules are saved, but nothing is joining calls right now.
export async function getStatus() {
  const heartbeat = await workerHeartbeatRepository.find();
  const isRecent = heartbeat && Date.now() - heartbeat.lastSeenAt.getTime() < limits.workerSeenWithinMs;
  return { status: isRecent ? "OK" : "DEGRADED", workerLastSeenAt: heartbeat?.lastSeenAt ?? null };
}
