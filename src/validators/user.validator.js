import { z } from "zod";
import { name, newPassword } from "./auth.validator.js";
import { atLeastOneField, timezone } from "./common.validator.js";

export const updateBody = z
  .strictObject({
    name: name.optional(),
    timezone: timezone.optional(),
    notifyOnCompletion: z.boolean().optional(),
    notifyOnFailure: z.boolean().optional(),
  })
  .refine(...atLeastOneField);

export const passwordBody = z.strictObject({
  currentPassword: z.string().min(1, "is required").max(128),
  newPassword,
});
