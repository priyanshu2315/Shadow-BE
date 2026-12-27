import { prisma } from "../config/database.js";

const ID = 1;

export const find = () => prisma.deployment.findUnique({ where: { id: ID } });

export const save = (bridgeMode) =>
  prisma.deployment.upsert({ where: { id: ID }, create: { id: ID, bridgeMode }, update: { bridgeMode } });
