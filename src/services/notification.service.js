import * as notificationRepository from "../repositories/notification.repository.js";
import * as accessService from "./access.service.js";

export const list = (user, filters) => notificationRepository.list({ userId: user.id, ...filters });

export async function markRead(user, id) {
  accessService.requireOwned(user, await notificationRepository.findById(id), "Notification");
  await notificationRepository.markRead(id, new Date());
  return notificationRepository.countUnread(user.id);
}

export const markAllRead = (user) => notificationRepository.markAllRead(user.id, new Date());
