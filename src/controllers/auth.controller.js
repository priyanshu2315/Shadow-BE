import * as authService from "../services/auth.service.js";
import { toUserResponse } from "./user.controller.js";

const toSessionResponse = ({ token, expiresAt, user }) => ({ token, expiresAt, user: toUserResponse(user) });

export async function register(req, res) {
  const result = await authService.register(req.validated.body);
  res.status(201).json({ data: { ...toSessionResponse(result), verificationRequired: result.verificationRequired } });
}

export async function login(req, res) {
  res.json({ data: toSessionResponse(await authService.login(req.validated.body)) });
}

export async function loginByEmailLink(req, res) {
  res.json({ data: toSessionResponse(await authService.loginByEmailLink(req.validated.body.token)) });
}

export async function logout(req, res) {
  await authService.logout(req.sessionId);
  res.status(204).end();
}

export async function verifyEmail(req, res) {
  await authService.verifyEmail(req.validated.body.token);
  res.status(204).end();
}

export async function resendVerification(req, res) {
  await authService.resendVerification(req.validated.body.email);
  res.status(202).json({ data: { message: "If this account needs confirmation, an email is on its way." } });
}

export async function forgotPassword(req, res) {
  await authService.forgotPassword(req.validated.body.email);
  res.status(202).json({ data: { message: "If an account exists for this email, a reset link is on its way." } });
}

export async function resetPassword(req, res) {
  await authService.resetPassword(req.validated.body);
  res.status(204).end();
}
