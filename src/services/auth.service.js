import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { limits } from "../config/limits.js";
import * as authTokenRepository from "../repositories/auth-token.repository.js";
import * as sessionRepository from "../repositories/session.repository.js";
import * as userRepository from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import { hashToken } from "../utils/token.js";
import * as authEmailService from "./auth-email.service.js";
import * as realtimeService from "./realtime.service.js";

const HOUR = 60 * 60 * 1000;
const unauthenticated = () => new AppError(401, "Please sign in again.", "UNAUTHENTICATED");

// Checked for unknown emails too, so both answers take the same time.
const decoyHash = await hashPassword("not a real password");

async function startSession(user, ttlMs = env.SESSION_TTL_HOURS * HOUR) {
  const session = await sessionRepository.create(user.id, new Date(Date.now() + ttlMs));
  const token = jwt.sign(
    { sub: user.id, sid: session.id, exp: Math.floor(session.expiresAt.getTime() / 1000) },
    env.JWT_SECRET,
    { algorithm: "HS256" },
  );
  return { token, expiresAt: session.expiresAt };
}

export async function register({ name, email, password, timezone }) {
  const user = await userRepository.create({ name, email, timezone, passwordHash: await hashPassword(password) });
  if (!user) throw new AppError(409, "An account with this email already exists.", "EMAIL_TAKEN");
  await authEmailService.queueEmail(user.id, "VERIFY_EMAIL");
  if (env.REQUIRE_EMAIL_VERIFICATION) return { user, verificationRequired: true, token: null, expiresAt: null };
  return { user, verificationRequired: false, ...(await startSession(user)) };
}

export async function login({ email, password }) {
  const found = await userRepository.findCredentialsByEmail(email);
  const matches = await verifyPassword(password, found?.passwordHash ?? decoyHash);
  if (!found || !matches) throw new AppError(401, "The email or password is not correct.", "INVALID_LOGIN");

  const { passwordHash: _hidden, ...user } = found;
  if (user.disabledAt) throw new AppError(403, "This account is disabled.", "ACCOUNT_DISABLED");
  if (env.REQUIRE_EMAIL_VERIFICATION && !user.emailVerifiedAt) {
    throw new AppError(403, "Confirm your email address before signing in.", "EMAIL_NOT_VERIFIED");
  }
  return { user, ...(await startSession(user)) };
}

// The link in an email about a call signs in without a password. It works until it expires or the
// password changes, and its session is shorter than a normal one.
export async function loginByEmailLink(token) {
  const userId = await authTokenRepository.findUserId(hashToken(token), "EMAIL_LINK", new Date());
  const user = userId && (await userRepository.findById(userId));
  if (!user || user.disabledAt) throw new AppError(400, "This link has expired. Please sign in.", "INVALID_TOKEN");
  return { user, ...(await startSession(user, limits.emailLinkTtlMs)) };
}

// Runs on every request, so a signed-out session or a disabled account is refused at once.
export async function authenticate(token) {
  if (typeof token !== "string") throw unauthenticated();
  let claims;
  try {
    claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    throw unauthenticated();
  }
  const [session, user] = await Promise.all([
    sessionRepository.findActive(claims.sid, new Date()),
    userRepository.findById(claims.sub),
  ]);
  if (!session || !user || session.userId !== user.id || user.disabledAt) throw unauthenticated();
  return { user, sessionId: session.id };
}

export async function logout(sessionId) {
  await sessionRepository.revoke(sessionId, new Date());
  realtimeService.disconnectSession(sessionId);
}

export async function verifyEmail(token) {
  const userId = await authTokenRepository.consume(hashToken(token), "VERIFY_EMAIL", new Date());
  if (!userId) throw new AppError(400, "This link is invalid or has expired. Ask for a new one.", "INVALID_TOKEN");
  await userRepository.update(userId, { emailVerifiedAt: new Date() });
}

// Both functions behave the same whether or not the account exists.
export async function resendVerification(email) {
  const user = await userRepository.findByEmail(email);
  await queueOrFail(user?.id, "VERIFY_EMAIL");
}

export async function forgotPassword(email) {
  const user = await userRepository.findByEmail(email);
  await queueOrFail(user?.id, "RESET_PASSWORD");
}

async function queueOrFail(userId = null, type) {
  const queued = await authEmailService.queueEmail(userId, type);
  if (!queued) throw new AppError(503, "Email is not available right now. Try again in a few minutes.", "SERVICE_DEGRADED");
}

export async function resetPassword({ token, password }) {
  const passwordHash = await hashPassword(password);
  const userId = await authTokenRepository.consume(hashToken(token), "RESET_PASSWORD", new Date());
  if (!userId) throw new AppError(400, "This link is invalid or has expired. Ask for a new one.", "INVALID_TOKEN");
  await userRepository.changePassword(userId, passwordHash, new Date());
  // Opening the emailed link also proves that the address belongs to the user.
  const user = await userRepository.findById(userId);
  if (!user.emailVerifiedAt) await userRepository.update(userId, { emailVerifiedAt: new Date() });
  realtimeService.disconnectUser(userId);
}
