import { z } from "zod";
import { atLeastOneField, clockTime, listOf, localDate, meetingUrl, page, search, sortOrder } from "./common.validator.js";

export const updateBody = z
  .strictObject({
    meetingUrl: meetingUrl.nullable().optional(),
    startTime: clockTime.optional(),
    endTime: clockTime.optional(),
    summaryEnabled: z.boolean().optional(),
  })
  .refine(...atLeastOneField);

export const listQuery = z.strictObject({
  ...page,
  scope: z.enum(["upcoming", "active", "past"]).optional(),
  scheduleId: z.uuid().optional(),
  status: listOf([
    "NEEDS_LINK",
    "SCHEDULED",
    "JOINING",
    "WAITING_FOR_HOST",
    "IN_PROGRESS",
    "RECONNECTING",
    "COMPLETED",
    "SKIPPED",
    "FAILED",
    "CANCELLED",
  ]),
  summaryStatus: listOf(["OFF", "PENDING", "GENERATING", "READY", "UNAVAILABLE", "FAILED"]),
  dateFrom: localDate.optional(),
  dateTo: localDate.optional(),
  search,
  sortOrder: sortOrder.default("desc"),
});
