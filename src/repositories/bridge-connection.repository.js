import { prisma } from "../config/database.js";

const fields = {
  id: true,
  userId: true,
  maskedIdentifier: true,
  identifierHash: true,
  secretRef: true,
  status: true,
  statusReason: true,
  lastVerifiedAt: true,
};

export const findCurrent = (userId, db = prisma) =>
  db.bridgeConnection.findFirst({ where: { userId, status: { not: "DISCONNECTED" } }, select: fields });

export const create = (data, db = prisma) => db.bridgeConnection.create({ data, select: fields });

export const update = (id, data, db = prisma) =>
  db.bridgeConnection.update({ where: { id }, data, select: fields });

export const deleteAllForUser = (userId, db = prisma) => db.bridgeConnection.deleteMany({ where: { userId } });
