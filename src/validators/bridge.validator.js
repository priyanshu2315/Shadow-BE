import { z } from "zod";

export const credentialsBody = z.strictObject({
  identifier: z.string().trim().min(3, "must have at least 3 characters").max(254),
  password: z.string().min(1, "is required").max(256),
});
