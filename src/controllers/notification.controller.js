import * as notificationService from "../services/notification.service.js";

export async function list(req, res) {
  res.json({ data: await notificationService.list(req.user, req.validated.query) });
}

export async function markRead(req, res) {
  res.json({ data: { unreadCount: await notificationService.markRead(req.user, req.validated.params.id) } });
}

export async function markAllRead(req, res) {
  await notificationService.markAllRead(req.user);
  res.json({ data: { unreadCount: 0 } });
}
