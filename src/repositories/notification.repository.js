import { prisma } from "../config/database.js";

const fields = {
  id: true,
  type: true,
  title: true,
  body: true,
  action: true,
  callId: true,
  scheduleId: true,
  readAt: true,
  createdAt: true,
};

// Returns null when the same alert was already sent.
export async function createOnce(data, db = prisma) {
  const [created] = await db.notification.createManyAndReturn({ data: [data], skipDuplicates: true, select: fields });
  return created ?? null;
}

export async function list({ userId, unreadOnly, skip, limit }) {
  const where = { userId, ...(unreadOnly && { readAt: null }) };
  const [array, totalCount, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where,
      select: fields,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip,
      take: limit,
    }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { array, totalCount, unreadCount };
}

export const countUnread = (userId) => prisma.notification.count({ where: { userId, readAt: null } });

export const findById = (id) => prisma.notification.findUnique({ where: { id }, select: { ...fields, userId: true } });

export const markRead = (id, readAt) =>
  prisma.notification.updateMany({ where: { id, readAt: null }, data: { readAt } });

export const markAllRead = (userId, readAt) =>
  prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt } });

export const deleteAllForUser = (userId, db = prisma) => db.notification.deleteMany({ where: { userId } });
