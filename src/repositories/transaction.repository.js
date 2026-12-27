import { prisma } from "../config/database.js";

// Runs `work` in one transaction while holding the user's row.
// Everything that changes one user's schedules or calls goes through here, so a check
// (for example "does this overlap?") stays true until the write is saved.
export function withUserLock(userId, work) {
  return prisma.$transaction(async (db) => {
    await db.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
    return work(db);
  });
}
