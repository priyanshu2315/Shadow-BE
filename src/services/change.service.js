import { limits } from "../config/limits.js";
import * as auditRepository from "../repositories/audit.repository.js";
import * as notificationRepository from "../repositories/notification.repository.js";
import { withUserLock } from "../repositories/transaction.repository.js";
import { bridge } from "./bridge.service.js";
import * as callEmailService from "./call-email.service.js";
import * as queueService from "./queue.service.js";
import * as realtimeService from "./realtime.service.js";

// Runs a change to one user's schedules or calls in one locked transaction.
// Live updates and follow-up jobs are collected and sent only after the change is saved.
// `now` is the time on the user's clock.
export async function runChange(userId, now, work) {
  const calls = new Map();
  const schedules = new Map();
  const notifications = [];
  const summaries = [];
  const results = [];

  const result = await withUserLock(userId, (db) =>
    work(db, {
      call: (call) => calls.set(call.id, { callId: call.id, scheduleId: call.scheduleId, status: call.status }),
      schedule: (id, status) => schedules.set(id, { scheduleId: id, status }),
      summarize: (callId) => summaries.push(callId),
      emailResult: (callId) => results.push(callId),
      audit: (event) => auditRepository.record({ userId, actor: "USER", createdAt: now, ...event }, db),
      notify: async (notification) => {
        const created = await notificationRepository.createOnce({ userId, createdAt: now, ...notification }, db);
        if (created) notifications.push(created);
      },
    }),
  );

  for (const payload of calls.values()) realtimeService.publish(userId, "call.updated", payload);
  for (const payload of schedules.values()) realtimeService.publish(userId, "schedule.updated", payload);
  for (const payload of notifications) realtimeService.publish(userId, "notification.created", payload);
  await Promise.all([
    ...summaries.map((callId) => queueService.enqueue("summary", { callId }, bridge.holdsSessions ? { delay: limits.summaryDelayMs } : {})),
    ...results.map(callEmailService.queueResult),
  ]);
  return result;
}
