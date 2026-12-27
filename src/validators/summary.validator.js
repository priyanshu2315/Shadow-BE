import { z } from "zod";
import { localDate, page, search, sortOrder } from "./common.validator.js";

export const callParams = z.strictObject({ callId: z.uuid("must be a valid ID") });

export const listQuery = z.strictObject({
  ...page,
  scheduleId: z.uuid().optional(),
  search,
  dateFrom: localDate.optional(),
  dateTo: localDate.optional(),
  sortOrder: sortOrder.default("desc"),
});
