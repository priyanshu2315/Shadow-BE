import { prisma } from "../config/database.js";

export const create = (userId, expiresAt) =>
  prisma.session.create({ data: { userId, expiresAt }, select: { id: true, expiresAt: true } });

export const findActive = (id, now) =>
  prisma.session.findFirst({
    where: { id, revokedAt: null, expiresAt: { gt: now } },
    select: { id: true, userId: true },
  });

export const revoke = (id, now) =>
  prisma.session.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } });

export const deleteExpired = (before) => prisma.session.deleteMany({ where: { expiresAt: { lt: before } } });
