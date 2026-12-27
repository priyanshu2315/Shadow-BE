import { prisma } from "../config/database.js";

export const record = (data, db = prisma) => db.auditEvent.create({ data, select: { id: true } });

export const recordMany = (data, db = prisma) => db.auditEvent.createMany({ data });

export const listForCall = (callId) =>
  prisma.auditEvent.findMany({
    where: { callId },
    select: { action: true, actor: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });

export const deleteAllForUser = (userId, db = prisma) => db.auditEvent.deleteMany({ where: { userId } });
