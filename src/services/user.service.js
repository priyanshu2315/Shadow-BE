import * as userRepository from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import * as realtimeService from "./realtime.service.js";

// A new default timezone applies to new schedules only. Saved schedules keep their own.
export const updateProfile = (user, changes) => userRepository.update(user.id, changes);

export async function changePassword(user, sessionId, { currentPassword, newPassword }) {
  const { passwordHash } = await userRepository.findCredentialsById(user.id);
  if (!(await verifyPassword(currentPassword, passwordHash))) {
    throw new AppError(422, "The current password is not correct.", "WRONG_PASSWORD");
  }
  await userRepository.changePassword(user.id, await hashPassword(newPassword), new Date(), sessionId);
  realtimeService.disconnectUser(user.id, sessionId);
}
