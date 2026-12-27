import { env } from "../config/env.js";
import * as deploymentRepository from "../repositories/deployment.repository.js";
import * as userRepository from "../repositories/user.repository.js";

// Simulated and live history must never mix, so a database with accounts keeps its mode.
export async function checkDatabaseMode() {
  const [saved, isInUse] = await Promise.all([deploymentRepository.find(), userRepository.existsAny()]);
  // Databases from before this check held simulated data only.
  const mode = saved?.bridgeMode ?? "simulation";
  if (isInUse && mode !== env.BRIDGE_MODE) {
    throw new Error(
      `This database holds ${mode} data, but BRIDGE_MODE is ${env.BRIDGE_MODE}. Use a separate, empty database for ${env.BRIDGE_MODE}.`,
    );
  }
  if (saved?.bridgeMode !== env.BRIDGE_MODE) await deploymentRepository.save(env.BRIDGE_MODE);
}
