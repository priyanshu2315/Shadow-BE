import { z } from "zod";
import { isTimezone } from "../utils/local-time.js";

// Building blocks shared by the validators of several resources.

export const localDate = z.iso.date("must be a date like 2027-01-04");
export const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "must be a 24-hour time like 09:45");
export const timezone = z.string().max(64).refine(isTimezone, "must be a timezone like Asia/Kolkata");
export const meetingUrl = z.string().trim().min(1, "is required").max(2048);

export const idParams = z.strictObject({ id: z.uuid("must be a valid ID") });

// Query strings contain text only. Unknown keys are refused, so a typing mistake is noticed.
export const page = {
  skip: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
export const sortOrder = z.enum(["asc", "desc"]);
export const search = z.string().trim().max(120).optional();

// Accepts "FAILED" and "FAILED,SKIPPED".
export const listOf = (values) =>
  z
    .string()
    .transform((value) => value.split(",").filter(Boolean))
    .pipe(z.array(z.enum(values)).min(1))
    .optional();

export const atLeastOneField = [
  (value) => Object.values(value).some((item) => item !== undefined),
  "Send at least one field to change",
];
