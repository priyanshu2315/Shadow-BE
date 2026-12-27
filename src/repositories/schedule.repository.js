import { prisma } from "../config/database.js";

export const findById = (id, db = prisma) => db.schedule.findUnique({ where: { id } });

export const findByRequestId = (userId, requestId, db = prisma) =>
  db.schedule.findUnique({ where: { userId_requestId: { userId, requestId } } });

export const create = (data, db = prisma) => db.schedule.create({ data });

export const update = (id, data, db = prisma) => db.schedule.update({ where: { id }, data });

export const remove = (id, db = prisma) => db.schedule.delete({ where: { id }, select: { id: true } });

const SORT_FIELDS = { createdAt: "createdAt", meetingName: "meetingName", status: "status" };

export async function list({ userId, search, status, skip, limit, sortBy, sortOrder }) {
  const where = {
    userId,
    ...(status && { status }),
    ...(search && { meetingName: { contains: search, mode: "insensitive" } }),
  };
  const [array, totalCount] = await Promise.all([
    prisma.schedule.findMany({
      where,
      orderBy: [{ [SORT_FIELDS[sortBy]]: sortOrder }, { id: "asc" }],
      skip,
      take: limit,
    }),
    prisma.schedule.count({ where }),
  ]);
  return { array, totalCount };
}

export async function countByStatus(userId) {
  const groups = await prisma.schedule.groupBy({ by: ["status"], where: { userId }, _count: true });
  return Object.fromEntries(groups.map((group) => [group.status, group._count]));
}

// Running series whose dates may continue after the rows already created.
export const listOpenSeries = (userId, excludeScheduleId, db = prisma) =>
  db.schedule.findMany({
    where: {
      userId,
      type: "RECURRING",
      status: "SCHEDULED",
      ...(excludeScheduleId && { id: { not: excludeScheduleId } }),
    },
  });

// Running series whose rows end within `leadDays`, measured on each owner's own clock.
export const listNeedingCalls = ({ now, leadDays }) =>
  prisma.$queryRaw`
    SELECT s."id", s."userId" FROM "schedules" s
    LEFT JOIN "simulation_states" st ON st."userId" = s."userId"
    WHERE s."type" = 'RECURRING' AND s."status" = 'SCHEDULED'
      AND COALESCE(st."jobStatus", 'IDLE') <> 'RUNNING'
      AND s."materializedThrough" < to_char(
        (${now}::timestamptz + COALESCE(st."clockOffsetMs", 0) * interval '1 millisecond') AT TIME ZONE 'UTC'
          + ${leadDays}::int * interval '1 day', 'YYYY-MM-DD')`;

export const pauseAllScheduled = (userId, pauseReason, db = prisma) =>
  db.schedule.updateManyAndReturn({
    where: { userId, status: "SCHEDULED" },
    data: { status: "PAUSED", pauseReason },
    select: { id: true },
  });

export const deleteAllForUser = (userId, db = prisma) => db.schedule.deleteMany({ where: { userId } });
