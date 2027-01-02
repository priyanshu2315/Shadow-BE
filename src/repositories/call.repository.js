import { Prisma } from "@prisma/client";
import { prisma } from "../config/database.js";

export const ACTIVE = ["JOINING", "WAITING_FOR_HOST", "IN_PROGRESS", "RECONNECTING"];
export const UPCOMING = ["SCHEDULED", "NEEDS_LINK"];
const TERMINAL = ["COMPLETED", "SKIPPED", "FAILED", "CANCELLED"];

export const findById = (id, db = prisma) => db.call.findUnique({ where: { id } });

export const findWithSchedule = (id, db = prisma) =>
  db.call.findUnique({ where: { id }, include: { schedule: true } });

export const findDetail = (id) =>
  prisma.call.findUnique({
    where: { id },
    include: {
      connections: { select: { connectedAt: true, disconnectedAt: true }, orderBy: { connectedAt: "asc" } },
      mentions: { select: { id: true, heardAt: true, name: true, heardAs: true }, orderBy: { heardAt: "asc" } },
    },
  });

export const createMany = (data, db = prisma) => db.call.createMany({ data, skipDuplicates: true });

export const update = (id, data, db = prisma) => db.call.update({ where: { id }, data });

// Saves only if the call still has one of the expected statuses. Returns null when it has moved on.
export async function updateIfStatus(id, statuses, data, db = prisma) {
  const [call] = await db.call.updateManyAndReturn({ where: { id, status: { in: statuses } }, data });
  return call ?? null;
}

// One statement for all rows, because a hosted database makes a query per row slow.
export async function updateSettings(calls, db = prisma) {
  if (calls.length === 0) return;
  const rows = calls.map((call) => ({
    ...call,
    startAt: call.startAt.toISOString(),
    endAt: call.endAt.toISOString(),
  }));
  await db.$executeRaw`
    UPDATE "calls" AS c SET
      "meetingName" = u."meetingName", "localDate" = u."localDate",
      "startTime" = u."startTime", "endTime" = u."endTime", "timezone" = u."timezone",
      "startAt" = u."startAt", "endAt" = u."endAt", "timeIssue" = u."timeIssue",
      "linkCiphertext" = u."linkCiphertext", "maskedLink" = u."maskedLink",
      "summaryEnabled" = u."summaryEnabled", "linkOverridden" = u."linkOverridden",
        "photoGalleryId" = u."photoGalleryId",
      "timeOverridden" = u."timeOverridden", "summaryOverridden" = u."summaryOverridden",
      "status" = u."status"::"CallStatus", "reason" = u."reason",
      "summaryStatus" = u."summaryStatus"::"SummaryStatus", "summaryReason" = u."summaryReason",
      "precheckedAt" = NULL, "updatedAt" = now()
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS u(
      "id" text, "meetingName" text, "localDate" text, "startTime" text, "endTime" text, "timezone" text,
      "startAt" timestamptz, "endAt" timestamptz, "timeIssue" text, "linkCiphertext" text, "maskedLink" text,
      "summaryEnabled" boolean, "linkOverridden" boolean, "timeOverridden" boolean, "summaryOverridden" boolean,
        "photoGalleryId" text,
      "status" text, "reason" text, "summaryStatus" text, "summaryReason" text)
    WHERE c."id" = u."id"`;
}

export const deleteByIds = (ids, db = prisma) => db.call.deleteMany({ where: { id: { in: ids } } });

export const listFromDate = (scheduleId, localDate, db = prisma) =>
  db.call.findMany({ where: { scheduleId, localDate: { gte: localDate } }, orderBy: { localDate: "asc" } });

export const listUpcomingForSchedule = (scheduleId, now, db = prisma) =>
  db.call.findMany({
    where: { scheduleId, status: { in: UPCOMING }, startAt: { gt: now } },
    orderBy: { startAt: "asc" },
  });

export const countUnfinished = (scheduleId, db = prisma) =>
  db.call.count({ where: { scheduleId, status: { notIn: TERMINAL } } });

export const findActiveForUser = (userId, db = prisma) =>
  db.call.findFirst({ where: { userId, status: { in: ACTIVE } }, orderBy: { startAt: "asc" } });

export const findActiveForSchedule = (scheduleId, db = prisma) =>
  db.call.findFirst({ where: { scheduleId, status: { in: ACTIVE } }, select: { id: true } });

// Calls that hold a time slot: running ones, and upcoming ones of schedules that are not paused.
export const listBusy = ({ userId, from, to, excludeScheduleId, excludeCallId }, db = prisma) =>
  db.call.findMany({
    where: {
      userId,
      startAt: { lt: to },
      endAt: { gt: from },
      ...(excludeScheduleId && { scheduleId: { not: excludeScheduleId } }),
      ...(excludeCallId && { id: { not: excludeCallId } }),
      OR: [
        { status: { in: ACTIVE } },
        { status: { in: UPCOMING }, schedule: { status: "SCHEDULED" } },
      ],
    },
    select: {
      scheduleId: true,
      meetingName: true,
      localDate: true,
      startTime: true,
      endTime: true,
      timezone: true,
      startAt: true,
      endAt: true,
    },
    orderBy: { startAt: "asc" },
  });

export const cancelUpcoming = (scheduleId, reason, db = prisma) =>
  db.call.updateManyAndReturn({
    where: { scheduleId, status: { in: UPCOMING } },
    data: { status: "CANCELLED", reason },
    select: { id: true },
  });

export const skipMissed = ({ scheduleId, now, reason }, db = prisma) =>
  db.call.updateMany({
    where: { scheduleId, status: { in: UPCOMING }, startAt: { lte: now } },
    data: { status: "SKIPPED", reason },
  });

// Cancelled and skipped calls have nothing to summarise.
export const closeSummariesOfUnheldCalls = (scheduleId, reason, db = prisma) =>
  db.call.updateMany({
    where: { scheduleId, status: { in: ["CANCELLED", "SKIPPED"] }, summaryStatus: "PENDING" },
    data: { summaryStatus: "UNAVAILABLE", summaryReason: reason },
  });

// Next upcoming call and upcoming-call facts for several schedules at once.
export async function summarizeUpcoming(scheduleIds, now) {
  const [next, missing] = await Promise.all([
    prisma.call.findMany({
      where: { scheduleId: { in: scheduleIds }, status: { in: UPCOMING }, startAt: { gt: now } },
      orderBy: [{ scheduleId: "asc" }, { startAt: "asc" }],
      distinct: ["scheduleId"],
    }),
    prisma.call.groupBy({
      by: ["scheduleId"],
      where: { scheduleId: { in: scheduleIds }, status: "NEEDS_LINK", startAt: { gt: now } },
      _count: true,
    }),
  ]);
  return {
    next: new Map(next.map((call) => [call.scheduleId, call])),
    missingLinks: new Map(missing.map((group) => [group.scheduleId, group._count])),
  };
}

export async function list(filters) {
  const { userId, now, scope, scheduleId, status, summaryStatus, dateFrom, dateTo, search, onlyRunningSchedules, skip, limit, sortOrder } = filters;
  const scopes = {
    upcoming: { status: { in: UPCOMING }, startAt: { gt: now } },
    active: { status: { in: ACTIVE } },
    // Everything that has started or can no longer happen.
    past: { status: { in: TERMINAL } },
  };
  const where = {
    userId,
    AND: [
      scope ? scopes[scope] : {},
      status ? { status: { in: status } } : {},
      summaryStatus ? { summaryStatus: { in: summaryStatus } } : {},
      dateFrom ? { localDate: { gte: dateFrom } } : {},
      dateTo ? { localDate: { lte: dateTo } } : {},
      search ? { meetingName: { contains: search, mode: "insensitive" } } : {},
      scheduleId ? { scheduleId } : {},
      onlyRunningSchedules ? { schedule: { status: "SCHEDULED" } } : {},
    ],
  };
  const [array, totalCount] = await Promise.all([
    prisma.call.findMany({ where, orderBy: [{ startAt: sortOrder }, { id: "asc" }], skip, take: limit }),
    prisma.call.count({ where }),
  ]);
  return { array, totalCount };
}

export const countForUser = (userId, where) => prisma.call.count({ where: { userId, ...where } });

export const listBetween = (userId, from, to) =>
  prisma.call.findMany({
    where: { userId, startAt: { gte: from, lt: to } },
    orderBy: { startAt: "asc" },
  });

// ---------- Connection intervals ----------

export const openConnection = (callId, connectedAt, db = prisma) =>
  db.callConnection.create({ data: { callId, connectedAt }, select: { id: true } });

export const closeConnections = (callId, disconnectedAt, db = prisma) =>
  db.callConnection.updateMany({ where: { callId, disconnectedAt: null }, data: { disconnectedAt } });

export const listConnections = (callId, db = prisma) =>
  db.callConnection.findMany({ where: { callId }, orderBy: { connectedAt: "asc" } });

// ---------- Mentions ----------

export const addMention = (data, db = prisma) => db.callMention.create({ data, select: { id: true } });

export const findLastMention = (callId) =>
  prisma.callMention.findFirst({ where: { callId }, orderBy: { heardAt: "desc" } });

// ---------- History deletion ----------

// Without `startedBy`, cancelled and skipped future dates are deleted as well.
export const deleteHistory = ({ scheduleId, startedBy }, db = prisma) =>
  db.call.deleteMany({
    where: { scheduleId, status: { in: TERMINAL }, ...(startedBy && { startAt: { lte: startedBy } }) },
  });

export const countForSchedule = (scheduleId, db = prisma) => db.call.count({ where: { scheduleId } });

// ---------- Work that is due ----------

const activeList = Prisma.sql`('JOINING', 'WAITING_FOR_HOST', 'IN_PROGRESS', 'RECONNECTING')`;

// Every timed step a call may still need. PostgreSQL is the only source of truth for timing,
// so an edited, cancelled or paused call simply stops producing its old step.
// Equal times are ordered: finish the previous call before starting the next one.
const pendingSteps = (linkReminderLeadMs, precheckLeadMs) => Prisma.sql`
  SELECT c."id" AS "callId", c."userId", 'END' AS "type", c."endAt" AS "dueAt", 1 AS "priority"
    FROM "calls" c WHERE c."status" IN ${activeList}
  UNION ALL
  SELECT c."id", c."userId", 'RETRY', c."nextRetryAt", 2
    FROM "calls" c WHERE c."status" = 'RECONNECTING' AND c."nextRetryAt" IS NOT NULL
  UNION ALL
  SELECT c."id", c."userId", 'LINK_REMINDER', c."startAt" - ${linkReminderLeadMs} * interval '1 millisecond', 3
    FROM "calls" c JOIN "schedules" s ON s."id" = c."scheduleId" AND s."status" = 'SCHEDULED'
    WHERE c."status" = 'NEEDS_LINK' AND c."linkReminderAt" IS NULL
  UNION ALL
  SELECT c."id", c."userId", 'PRECHECK', c."startAt" - ${precheckLeadMs} * interval '1 millisecond', 4
    FROM "calls" c JOIN "schedules" s ON s."id" = c."scheduleId" AND s."status" = 'SCHEDULED'
    WHERE c."status" = 'SCHEDULED' AND c."precheckedAt" IS NULL
  UNION ALL
  SELECT c."id", c."userId", 'START', c."startAt", 5
    FROM "calls" c WHERE c."status" IN ('SCHEDULED', 'NEEDS_LINK')`;

// For the demo clock: the earliest step of one user up to `until` on that user's clock.
export async function findNextStep({ userId, until, linkReminderLeadMs, precheckLeadMs }) {
  const [step] = await prisma.$queryRaw`
    SELECT * FROM (${pendingSteps(linkReminderLeadMs, precheckLeadMs)}) AS steps
    WHERE "userId" = ${userId} AND "dueAt" <= ${until}
    ORDER BY "dueAt", "priority", "callId" LIMIT 1`;
  return step ?? null;
}

// For the worker: steps of all users due within `windowMs`, each on its own user's clock.
// `delayMs` is the real time left. Users with a running clock job are handled by that job.
export const listDueSteps = ({ now, windowMs, linkReminderLeadMs, precheckLeadMs, limit }) =>
  prisma.$queryRaw`
    SELECT steps."callId", steps."type", steps."dueAt",
      GREATEST(0, EXTRACT(EPOCH FROM steps."dueAt" - ${now}::timestamptz) * 1000 - COALESCE(st."clockOffsetMs", 0))::float8 AS "delayMs"
    FROM (${pendingSteps(linkReminderLeadMs, precheckLeadMs)}) AS steps
    LEFT JOIN "simulation_states" st ON st."userId" = steps."userId"
    WHERE COALESCE(st."jobStatus", 'IDLE') <> 'RUNNING'
      AND steps."dueAt" <= ${now}::timestamptz
        + (COALESCE(st."clockOffsetMs", 0) + ${windowMs}) * interval '1 millisecond'
    ORDER BY "delayMs", steps."priority" LIMIT ${limit}`;

// A worker that stopped before Bridge answered leaves the call in JOINING, or in
// RECONNECTING without a next attempt. Saving the time makes sure only one worker takes over.
export const claimStaleJoins = (before) =>
  prisma.call.updateManyAndReturn({
    where: { updatedAt: { lt: before }, OR: [{ status: "JOINING" }, { status: "RECONNECTING", nextRetryAt: null }] },
    data: { updatedAt: new Date() },
    select: { id: true, userId: true },
  });

// ---------- Live sessions held by a worker ----------

// Says "still connected" for these calls and returns the ids that are still running.
export async function touchSessions(ids, now) {
  const calls = await prisma.call.updateManyAndReturn({
    where: { id: { in: ids }, status: { in: ACTIVE } },
    data: { sessionSeenAt: now },
    select: { id: true },
  });
  return calls.map(({ id }) => id);
}

export const listLostSessions = (before) =>
  prisma.call.findMany({
    where: { status: { in: ["WAITING_FOR_HOST", "IN_PROGRESS"] }, sessionSeenAt: { lt: before } },
  });

// ---------- Summary processing ----------

export async function claimSummary(id) {
  const [call] = await prisma.call.updateManyAndReturn({
    where: { id, summaryStatus: "PENDING", status: { in: ["COMPLETED", "FAILED"] } },
    data: { summaryStatus: "GENERATING" },
  });
  return call ?? null;
}

export async function setSummaryStatus(id, from, summaryStatus, summaryReason = null, db = prisma) {
  const { count } = await db.call.updateMany({
    where: { id, summaryStatus: from },
    data: { summaryStatus, summaryReason },
  });
  return count === 1;
}

// Says "still working", so maintenance does not start the same summary again.
export const touchSummary = (id) =>
  prisma.call.updateMany({ where: { id, summaryStatus: "GENERATING" }, data: { updatedAt: new Date() } });

export const listPendingSummaries = (userId) =>
  prisma.call.findMany({
    where: { ...(userId && { userId }), summaryStatus: "PENDING", status: { in: ["COMPLETED", "FAILED"] } },
    select: { id: true },
  });

export const resetStaleSummaries = (before) =>
  prisma.call.updateMany({
    where: { summaryStatus: "GENERATING", updatedAt: { lt: before } },
    data: { summaryStatus: "PENDING" },
  });
