import { env } from "../config/env.js";
import { limits } from "../config/limits.js";
import { mailer } from "../config/mailer.js";
import * as authTokenRepository from "../repositories/auth-token.repository.js";
import * as callRepository from "../repositories/call.repository.js";
import * as userRepository from "../repositories/user.repository.js";
import { formatClockTime, formatDate, formatTimeRange } from "../utils/local-time.js";
import { createLinkToken, hashToken } from "../utils/token.js";
import { describeMatch, reasonLabel } from "./call-view.service.js";
import * as queueService from "./queue.service.js";

// Emails about one call. They reach the phone of a user who has not opened Shadow. The queue sends
// them at once and tries again after a problem. A job holds only IDs and times, nothing private.

// The demo clock can pass a month of calls in a minute, so simulated calls send no emails.
const enqueue = (name, data) => env.BRIDGE_MODE === "live" && queueService.enqueue(name, data);

// `rejoinAt`: when Shadow comes back, or null.
export const queueMention = (callId, rejoinAt) => enqueue("mention-email", { callId, rejoinAt });
export const queueResult = (callId) => enqueue("result-email", { callId });

// Opens the call and signs the user in, so it works at once on a phone. The browser does not send
// the part behind # to a web server, so the token reaches no access log.
async function createLink(user, call) {
  const token = createLinkToken();
  await authTokenRepository.create({
    userId: user.id,
    type: "EMAIL_LINK",
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + limits.emailLinkTtlMs),
  });
  return `${env.FRONTEND_URL.replace(/\/$/, "")}/calls/${call.id}#signin=${token}`;
}

const send = async (user, call, { subject, text, ...more }) =>
  mailer.sendMail({
    from: env.EMAIL_FROM,
    to: user.email,
    subject,
    text: `${text}\n\nOpen the call in Shadow:\n${await createLink(user, call)}\n\nThis link signs you in without a password for 24 hours. Do not forward this email.`,
    ...more,
  });

export async function sendMention({ callId, rejoinAt }) {
  const call = await callRepository.findById(callId);
  // After a delay the meeting may be over, and then nobody waits for the user any more.
  if (!call || !callRepository.ACTIVE.includes(call.status)) return;
  const user = await userRepository.findById(call.userId);
  if (!user || user.disabledAt || !user.mentionEmail) return;

  const match = await callRepository.findLastMention(callId);
  const next = rejoinAt
    ? `Shadow joins again at ${formatClockTime(new Date(rejoinAt), call.timezone)}. To keep it out, open the call and choose “Leave now”.`
    : "The meeting ends before Shadow would join again.";
  await send(user, call, {
    subject: `Shadow left “${call.meetingName}”: somebody said your name`,
    text: `Somebody seems to have said your name in “${call.meetingName}”, so Shadow has left the call. Join it if you are needed.\n\n${match ? `${describeMatch(match)}\n\n` : ""}${next}\n\nShadow can react to a similar word. You can change the names or switch off these emails under Settings, Name alerts.`,
    priority: "high",
  });
}

const RESULTS = { COMPLETED: "Call over", FAILED: "Call failed", SKIPPED: "Call skipped" };

export async function sendResult({ callId }) {
  const call = await callRepository.findById(callId);
  if (!call || !RESULTS[call.status]) return;
  const user = await userRepository.findById(call.userId);
  if (!user || user.disabledAt) return;

  const at = (instant) => formatClockTime(instant, call.timezone);
  const attended =
    call.joinedAt && call.leftAt
      ? `Shadow joined at ${at(call.joinedAt)}, left at ${at(call.leftAt)} and was connected for ${formatLength(call.connectedSeconds)}.`
      : "Shadow was not in this call.";
  await send(user, call, {
    subject: `${RESULTS[call.status]}: “${call.meetingName}”`,
    text: `“${call.meetingName}” on ${formatDate(call.localDate)}, ${formatTimeRange(call)}\n\nResult: ${reasonLabel(call.reason)}.\n${attended}`,
  });
}

function formatLength(seconds) {
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes} min ${seconds % 60} sec` : `${seconds} sec`;
}
