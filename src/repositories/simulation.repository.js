import { prisma } from "../config/database.js";

export const find = (userId, db = prisma) => db.simulationState.findUnique({ where: { userId } });

export const update = (userId, data, db = prisma) => db.simulationState.update({ where: { userId }, data });

// Starts a clock or reset job unless one is already running. Returns null when busy.
export async function claimJob(userId, data) {
  const [state] = await prisma.simulationState.updateManyAndReturn({
    where: { userId, jobStatus: { not: "RUNNING" } },
    data: { ...data, jobStatus: "RUNNING" },
  });
  return state ?? null;
}

export const listRunningJobs = () =>
  prisma.simulationState.findMany({ where: { jobStatus: "RUNNING" }, select: { userId: true, jobStartedAt: true } });
