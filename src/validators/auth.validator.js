import { z } from "zod";
import { timezone } from "./common.validator.js";

export const email = z.string().trim().toLowerCase().max(254).pipe(z.email("must be a valid email address"));
export const newPassword = z.string().min(8, "must have at least 8 characters").max(128);
export const name = z.string().trim().min(1, "is required").max(80);
const token = z.string().min(20).max(200);

export const registerBody = z.strictObject({
  name,
  email,
  password: newPassword,
  timezone: timezone.default("Asia/Kolkata"),
});
export const loginBody = z.strictObject({ email, password: z.string().min(1, "is required").max(128) });
export const emailBody = z.strictObject({ email });
export const tokenBody = z.strictObject({ token });
export const resetPasswordBody = z.strictObject({ token, password: newPassword });
