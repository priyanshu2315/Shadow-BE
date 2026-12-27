import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";
import { limits } from "../config/limits.js";
import { AppError } from "../utils/app-error.js";

// Counted per IP address and per API process.
const createLimiter = (options) =>
  rateLimit({
    windowMs: limits.authWindowMs,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: () => {
      throw new AppError(429, "Too many attempts. Wait 15 minutes and try again.", "TOO_MANY_ATTEMPTS");
    },
    ...options,
  });

// Slows down password guessing. Successful requests do not count.
export const limitAuthAttempts = createLimiter({ limit: limits.authAttemptsPerWindow, skipSuccessfulRequests: true });

// Stops one visitor from flooding somebody's mailbox.
export const limitEmailRequests = createLimiter({ limit: limits.emailRequestsPerWindow });

// Real sign-ins, counted per user: too many could lock the Bridge account.
export const limitCredentialChecks = createLimiter({
  limit: limits.credentialChecksPerWindow,
  keyGenerator: (req) => req.user.id,
  skip: () => env.BRIDGE_MODE === "simulation",
});
