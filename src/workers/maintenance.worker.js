import * as maintenanceService from "../services/maintenance.service.js";

export async function runTick() {
  await maintenanceService.planDueSteps();
  await maintenanceService.recoverLostSessions();
  await maintenanceService.resumeStaleJoins();
}

export const runMaintenance = () => maintenanceService.runMaintenance();
