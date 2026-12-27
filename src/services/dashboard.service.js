import * as bridgeConnectionRepository from "../repositories/bridge-connection.repository.js";
import * as callRepository from "../repositories/call.repository.js";
import * as notificationRepository from "../repositories/notification.repository.js";
import * as scheduleRepository from "../repositories/schedule.repository.js";
import * as summaryRepository from "../repositories/summary.repository.js";
import { localDateOf, resolveCallTimes } from "../utils/local-time.js";
import { toConnectionView } from "./bridge-connection.service.js";
import { toCallView } from "./call-view.service.js";
import * as clockService from "./clock.service.js";
import * as workerHealthService from "./worker-health.service.js";

const LIST_SIZE = 5;
const DAY = 24 * 60 * 60 * 1000;

export async function get(user) {
  const now = await clockService.now(user.id);
  const today = localDateOf(now, user.timezone);
  const dayStart = resolveCallTimes({ localDate: today, startTime: "00:00", endTime: "00:00", timezone: user.timezone }).startAt;
  const page = { userId: user.id, now, skip: 0, limit: LIST_SIZE };

  const [connection, schedules, todaysCalls, active, upcoming, missingLinks, failures, summaries, unread, service] =
    await Promise.all([
      bridgeConnectionRepository.findCurrent(user.id),
      scheduleRepository.countByStatus(user.id),
      callRepository.listBetween(user.id, dayStart, new Date(dayStart.getTime() + DAY)),
      callRepository.list({ ...page, scope: "active", sortOrder: "asc" }),
      callRepository.list({ ...page, limit: 1, scope: "upcoming", sortOrder: "asc", onlyRunningSchedules: true }),
      callRepository.list({ ...page, scope: "upcoming", status: ["NEEDS_LINK"], sortOrder: "asc", onlyRunningSchedules: true }),
      callRepository.list({ ...page, status: ["FAILED"], sortOrder: "desc" }),
      summaryRepository.list({ ...page, sortOrder: "desc" }),
      notificationRepository.countUnread(user.id),
      workerHealthService.getStatus(),
    ]);
  const view = (call) => toCallView(call, now);

  return {
    now,
    today,
    service,
    connection: toConnectionView(connection),
    counts: {
      schedules: { scheduled: schedules.SCHEDULED ?? 0, paused: schedules.PAUSED ?? 0 },
      callsToday: todaysCalls.length,
      callsNeedingLink: missingLinks.totalCount,
      unreadNotifications: unread,
    },
    nextCall: upcoming.array[0] ? view(upcoming.array[0]) : null,
    activeCalls: active.array.map(view),
    todaysCalls: todaysCalls.map(view),
    missingLinks: missingLinks.array.map(view),
    recentFailures: failures.array.map(view),
    recentSummaries: summaries.array,
  };
}
