import { env } from "../config/env.js";
import { limits } from "../config/limits.js";
import { logger } from "../config/logger.js";
import { mailer } from "../config/mailer.js";
import * as authTokenRepository from "../repositories/auth-token.repository.js";
import * as userRepository from "../repositories/user.repository.js";
import { createToken, hashToken } from "../utils/token.js";
import * as queueService from "./queue.service.js";

const emails = {
  VERIFY_EMAIL: {
    ttlMs: limits.verifyEmailTtlMs,
    path: "/verify-email",
    subject: "Confirm your email for Shadow",
    text: (link) => `Confirm your email address to finish setting up Shadow:\n\n${link}\n\nThis link works for 24 hours.`,
  },
  RESET_PASSWORD: {
    ttlMs: limits.resetPasswordTtlMs,
    path: "/reset-password",
    subject: "Reset your Shadow password",
    text: (link) =>
      `Choose a new password for Shadow:\n\n${link}\n\nThis link works for 1 hour. If you did not ask for it, ignore this email.`,
  },
};

// The job holds only an ID. The worker creates the private link, so it never passes through Redis.
export const queueEmail = (userId, type) => queueService.enqueue("auth-email", { userId, type });

export async function sendEmail(userId, type) {
  const user = userId && (await userRepository.findById(userId));
  if (!user || user.disabledAt || (type === "VERIFY_EMAIL" && user.emailVerifiedAt)) return;

  const email = emails[type];
  const token = createToken();
  await authTokenRepository.replace({
    userId,
    type,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + email.ttlMs),
  });

  const link = `${env.FRONTEND_URL.replace(/\/$/, "")}${email.path}?token=${token}`;
  await mailer.sendMail({ from: env.EMAIL_FROM, to: user.email, subject: email.subject, text: email.text(link) });
  if (env.EMAIL_DRIVER === "log" && env.NODE_ENV === "development") {
    logger.info("Development email (not sent)", { subject: email.subject, link });
  }
}
