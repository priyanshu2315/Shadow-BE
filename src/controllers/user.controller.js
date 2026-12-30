import * as userService from "../services/user.service.js";

export const toUserResponse = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  timezone: user.timezone,
  notifyOnCompletion: user.notifyOnCompletion,
  notifyOnFailure: user.notifyOnFailure,
  mentionNames: user.mentionNames,
  mentionEmail: user.mentionEmail,
  isEmailVerified: user.emailVerifiedAt !== null,
});

export function getMe(req, res) {
  res.json({ data: toUserResponse(req.user) });
}

export async function updateMe(req, res) {
  res.json({ data: toUserResponse(await userService.updateProfile(req.user, req.validated.body)) });
}

export async function changePassword(req, res) {
  await userService.changePassword(req.user, req.sessionId, req.validated.body);
  res.status(204).end();
}
