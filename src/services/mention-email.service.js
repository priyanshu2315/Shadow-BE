import { env } from "../config/env.js";
import { mailer } from "../config/mailer.js";
import * as callRepository from "../repositories/call.repository.js";
import * as userRepository from "../repositories/user.repository.js";
import * as queueService from "./queue.service.js";

// Reaches the phone of a user who has not opened Shadow. The queue sends it at once and tries
// again after a problem. The job holds only an ID.
export const queueEmail = (callId) => queueService.enqueue("mention-email", { callId });

export async function sendEmail(callId) {
  const call = await callRepository.findById(callId);
  // After a delay the meeting may be over, and then nobody waits for the user any more.
  if (call?.status !== "IN_PROGRESS") return;
  const user = await userRepository.findById(call.userId);
  if (!user || user.disabledAt || !user.mentionEmail) return;

  const link = `${env.FRONTEND_URL.replace(/\/$/, "")}/calls/${call.id}`;
  await mailer.sendMail({
    from: env.EMAIL_FROM,
    to: user.email,
    subject: `Somebody may have said your name in “${call.meetingName}”`,
    text: `Somebody may have said your name in “${call.meetingName}”. The meeting is running now. Join it if you are needed.\n\nOpen the call in Shadow:\n${link}\n\nShadow can react to a similar word. You can change the names or switch off these emails under Settings, Name alerts.`,
    priority: "high",
  });
}
