import { z } from "zod";
import { limits } from "../config/limits.js";
import { atLeastOneField, clockTime, localDate, meetingUrl, page, search, sortOrder, timezone } from "./common.validator.js";

const meetingName = z.string().trim().min(1, "is required").max(120);
const weekdays = z.array(z.int().min(1).max(7)).max(7);
const linkMode = z.enum(["SAME_LINK", "NEW_LINK_EACH_CALL"]);
const rejoinAfterSeconds = z.int().min(limits.rejoinSeconds.min).max(limits.rejoinSeconds.max);

const rule = {
  type: z.enum(["ONE_TIME", "RECURRING"]).default("ONE_TIME"),
  startDate: localDate,
  untilDate: localDate.nullish(),
  weekdays: weekdays.default([]),
  startTime: clockTime,
  endTime: clockTime,
  timezone,
  linkMode: linkMode.default("SAME_LINK"),
};

export const createBody = z.strictObject({
  requestId: z.uuid("must be a new UUID for every opened form"),
  meetingName,
  meetingUrl,
  ...rule,
  microphone: z.boolean().default(false),
  camera: z.boolean().default(false),
  photoGalleryId: z.uuid().nullable().default(null),
  summaryEnabled: z.boolean().default(false),
  notifyOnCompletion: z.boolean().optional(),
  notifyOnFailure: z.boolean().optional(),
  rejoinAfterSeconds: rejoinAfterSeconds.default(limits.rejoinSeconds.default),
});

export const previewBody = z.strictObject({ ...rule, meetingUrl: meetingUrl.optional() });

const changes = {
  photoGalleryId: z.uuid().nullable().optional(),
  fromCallId: z.uuid().optional(),
  meetingName: meetingName.optional(),
  startDate: localDate.optional(),
  untilDate: localDate.nullable().optional(),
  weekdays: weekdays.optional(),
  startTime: clockTime.optional(),
  endTime: clockTime.optional(),
  timezone: timezone.optional(),
  linkMode: linkMode.optional(),
  meetingUrl: meetingUrl.optional(),
  summaryEnabled: z.boolean().optional(),
  notifyOnCompletion: z.boolean().optional(),
  notifyOnFailure: z.boolean().optional(),
  rejoinAfterSeconds: rejoinAfterSeconds.optional(),
  overridePolicy: z.enum(["KEEP", "REPLACE"]).optional(),
};
export const updateBody = z.strictObject(changes).refine(...atLeastOneField);

export const listQuery = z.strictObject({
  ...page,
  search,
  status: z.enum(["SCHEDULED", "PAUSED", "FINISHED", "CANCELLED"]).optional(),
  sortBy: z.enum(["createdAt", "meetingName", "status"]).default("createdAt"),
  sortOrder: sortOrder.default("desc"),
});
