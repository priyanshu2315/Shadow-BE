import { z } from "zod";
import { env } from "../config/env.js";

const agentCredentials = z.strictObject({
  agentToken: z.string().trim().min(1).max(16384).regex(/^\S+$/),
});

const demoCredentials = z.strictObject({
  identifier: z.string().trim().min(3, "must have at least 3 characters").max(254),
  password: z.string().min(1, "is required").max(256),
});

export const credentialsBody = env.BRIDGE_MODE === "live" ? agentCredentials : z.union([agentCredentials, demoCredentials]);
