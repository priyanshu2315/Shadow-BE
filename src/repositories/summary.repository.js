import { prisma } from "../config/database.js";

const callFields = {
  select: {
    id: true,
    scheduleId: true,
    meetingName: true,
    localDate: true,
    startTime: true,
    endTime: true,
    timezone: true,
    startAt: true,
    endAt: true,
  },
};

export const findByCallId = (callId) =>
  prisma.summary.findUnique({ where: { callId }, include: { call: callFields } });

// Saves the text and the "Ready" state together. Returns false if the call is no longer waiting for it.
export const saveReady = (data) =>
  prisma.$transaction(async (db) => {
    const { count } = await db.call.updateMany({
      where: { id: data.callId, summaryStatus: "GENERATING" },
      data: { summaryStatus: "READY", summaryReason: null },
    });
    if (count === 0) return false;
    await db.summary.upsert({ where: { callId: data.callId }, create: data, update: data, select: { id: true } });
    return true;
  });

export const removeForCall = (callId, summaryReason) =>
  prisma.$transaction([
    prisma.summary.deleteMany({ where: { callId } }),
    prisma.call.update({
      where: { id: callId },
      data: { summaryStatus: "UNAVAILABLE", summaryReason },
      select: { id: true },
    }),
  ]);

export async function list({ userId, scheduleId, search, dateFrom, dateTo, skip, limit, sortOrder }) {
  const where = {
    userId,
    call: {
      ...(scheduleId && { scheduleId }),
      ...(search && { meetingName: { contains: search, mode: "insensitive" } }),
      ...((dateFrom || dateTo) && {
        localDate: { ...(dateFrom && { gte: dateFrom }), ...(dateTo && { lte: dateTo }) },
      }),
    },
  };
  const [array, totalCount] = await Promise.all([
    prisma.summary.findMany({
      where,
      select: { id: true, callId: true, overview: true, isPartial: true, createdAt: true, call: callFields },
      orderBy: [{ call: { startAt: sortOrder } }, { id: "asc" }],
      skip,
      take: limit,
    }),
    prisma.summary.count({ where }),
  ]);
  return { array, totalCount };
}
