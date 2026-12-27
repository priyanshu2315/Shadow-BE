import { prisma } from "../config/database.js";

const ID = "worker";

export const save = (lastSeenAt) =>
  prisma.workerHeartbeat.upsert({ where: { id: ID }, create: { id: ID, lastSeenAt }, update: { lastSeenAt } });

export const find = () => prisma.workerHeartbeat.findUnique({ where: { id: ID } });
