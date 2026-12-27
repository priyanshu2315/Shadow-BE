import { env } from "../config/env.js";
import * as simulationRepository from "../repositories/simulation.repository.js";

// Meetings run on the user's clock: real time plus the offset set in the simulation tools.
// Sign-in sessions and email links always use real time.
export async function now(userId) {
  if (env.BRIDGE_MODE === "live") return new Date();
  const state = await simulationRepository.find(userId);
  return new Date(Date.now() + Number(state?.clockOffsetMs ?? 0));
}

export const set = (userId, instant) =>
  simulationRepository.update(userId, { clockOffsetMs: BigInt(instant.getTime() - Date.now()) });
