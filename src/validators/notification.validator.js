import { z } from "zod";
import { page } from "./common.validator.js";

export const listQuery = z.strictObject({
  ...page,
  unreadOnly: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
});
