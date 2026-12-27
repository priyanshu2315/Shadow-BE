import { env } from "../config/env.js";
import { AppError } from "../utils/app-error.js";

// The demo tools can change the clock and delete calls, so they never touch live data.
export function requireSimulation(_req, _res, next) {
  if (env.BRIDGE_MODE !== "simulation") throw new AppError(404, "The simulation is switched off.", "SIMULATION_OFF");
  next();
}
