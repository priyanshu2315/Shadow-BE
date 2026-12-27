import { z } from "zod";
import { atLeastOneField } from "./common.validator.js";

export const settingsBody = z
  .strictObject({
    admission: z.enum(["AUTO", "MANUAL", "DENY", "NETWORK_ERROR"]).optional(),
    loginState: z.enum(["VALID", "EXPIRED", "VERIFICATION_REQUIRED"]).optional(),
    linkState: z.enum(["VALID", "EXPIRED"]).optional(),
    mediaConfirmed: z.boolean().optional(),
    captionsAvailable: z.boolean().optional(),
    summaryOutcome: z.enum(["SUCCESS", "FAIL"]).optional(),
  })
  .refine(...atLeastOneField);

export const advanceBody = z
  .strictObject({ minutes: z.int().min(1).optional(), to: z.iso.datetime({ offset: true }).optional() })
  .refine((value) => (value.minutes === undefined) !== (value.to === undefined), "Send either minutes or to");

export const resetBody = z.strictObject({ withDemoData: z.boolean() });

export const callEventBody = z.strictObject({
  event: z.enum(["ADMIT", "DENY", "HOST_END", "REMOVE", "NETWORK_DROP"]),
  recoverOnAttempt: z.int().min(1).max(2).nullable().default(null),
});
