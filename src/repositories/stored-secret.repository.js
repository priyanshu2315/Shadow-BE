import { prisma } from "../config/database.js";

export const create = (ciphertext) => prisma.storedSecret.create({ data: { ciphertext }, select: { id: true } });

export const findById = (id) => prisma.storedSecret.findUnique({ where: { id }, select: { ciphertext: true } });

export const remove = (id) => prisma.storedSecret.deleteMany({ where: { id } });
