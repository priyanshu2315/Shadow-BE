import { z } from "zod";
import { name, newPassword } from "./auth.validator.js";
import { atLeastOneField, timezone } from "./common.validator.js";

// Latin letters only, because the speech model knows no other script. Very short names sound
// like parts of other words.
const mentionName = z
  .string()
  .trim()
  .max(40)
  .regex(/^[\p{Script=Latin}\p{M}' .-]+$/u, "may contain only Latin letters")
  .refine((value) => (value.match(/\p{L}/gu) ?? []).length >= 3, "must have at least 3 letters");

export const updateBody = z
  .strictObject({
    name: name.optional(),
    timezone: timezone.optional(),
    notifyOnCompletion: z.boolean().optional(),
    notifyOnFailure: z.boolean().optional(),
    mentionNames: z.array(mentionName).max(5).optional(),
    mentionEmail: z.boolean().optional(),
  })
  .refine(...atLeastOneField);

export const passwordBody = z.strictObject({
  currentPassword: z.string().min(1, "is required").max(128),
  newPassword,
});
