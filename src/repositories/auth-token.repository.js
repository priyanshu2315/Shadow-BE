import { prisma } from "../config/database.js";

// A new link replaces older unused links of the same type.
export const replace = ({ userId, type, tokenHash, expiresAt }) =>
  prisma.$transaction([
    prisma.authToken.deleteMany({ where: { userId, type, usedAt: null } }),
    prisma.authToken.create({ data: { userId, type, tokenHash, expiresAt }, select: { id: true } }),
  ]);

// Uses the token once. Returns the user ID, or null if it is unknown, used or expired.
export async function consume(tokenHash, type, now) {
  const [used] = await prisma.authToken.updateManyAndReturn({
    where: { tokenHash, type, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
    select: { userId: true },
  });
  return used?.userId ?? null;
}

export const deleteExpired = (before) => prisma.authToken.deleteMany({ where: { expiresAt: { lt: before } } });
