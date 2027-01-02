import { ACTIVE, UPCOMING } from "../repositories/call.repository.js";

// Turns a stored call into what its owner may see. Links stay masked.

const REASONS = {
  SCHEDULED_END: "Reached the scheduled end",
  HOST_ENDED: "Host ended",
  USER_LEFT: "You ended the session",
  NAME_MENTIONED: "Left because somebody said your name",
  REMOVED_BY_HOST: "Removed by host",
  ADMISSION_DENIED: "Admission denied",
  NEVER_ADMITTED: "Never admitted",
  CONNECTION_LOST: "Connection lost",
  INVALID_LINK: "Invalid or expired link",
  LOGIN_EXPIRED: "Login expired",
  VERIFICATION_REQUIRED: "Bridge needs extra verification",
  INVALID_CREDENTIALS: "Bridge sign-in was refused",
  BRIDGE_UNAVAILABLE: "Bridge is not available",
  BRIDGE_NOT_CONNECTED: "Bridge is not connected",
  BRIDGE_DISCONNECTED: "Bridge was disconnected",
  MEDIA_UNCONFIRMED: "The selected media settings could not be confirmed",
  ASSISTANT_NOT_SHOWN: "The expected Bridge agent identity was not visible",
  ROOM_UNCONFIRMED: "The meeting room could not be confirmed",
  BRIDGE_NOT_READY: "Shadow could not confirm the agent identity on the Bridge page",
  WORKER_BUSY: "Too many calls were running at the same time",
  ANOTHER_CALL_ACTIVE: "Another call was still running",
  MISSING_LINK: "Missing link",
  START_MISSED: "Start missed",
  SKIPPED_BY_USER: "Skipped by you",
  SCHEDULE_PAUSED: "Schedule was paused",
  SCHEDULE_DELETED: "Schedule was deleted",
  EXECUTION_DISABLED: "Automatic joining is switched off",
  NONEXISTENT_TIME: "This local time does not exist on this date",
  SCHEDULE_CONFLICT: "Overlaps with another call",
  NOT_ADMITTED: "The call was never joined",
  CALL_NOT_HELD: "The call did not take place",
  NO_CAPTIONS: "The speech model or the Groq API key was missing on the server",
  INSUFFICIENT_CONTENT: "Too little content to summarise",
  PROCESSING_FAILED: "The summary could not be created",
  AI_LIMIT_REACHED: "The limit of the AI service is reached. Try again later",
  AI_KEY_REFUSED: "The AI service refused the API key of this server",
  AI_UNAVAILABLE: "The AI service did not answer. Try again later",
  DELETED_BY_USER: "You deleted this summary",
};

export const reasonLabel = (code) => (code ? (REASONS[code] ?? code) : null);

// Shadow is out of a running call because of a mention. It is back at `nextRetryAt`, unless the call ends first.
export const rejoinTime = (call) =>
  call.status === "RECONNECTING" && call.reason === "NAME_MENTIONED" && call.nextRetryAt < call.endAt ? call.nextRetryAt : null;

// "Matched “Priyanshu”, heard as “prian chew”." The second part only when it differs.
export function describeMatch({ name, heardAs }) {
  const heard = heardAs.toLowerCase();
  return heard === name.toLowerCase() ? `Matched “${name}”.` : `Matched “${name}”, heard as “${heard}”.`;
}

export const isEditable = (call, now) =>
  call.startAt > now &&
  (UPCOMING.includes(call.status) || (call.status === "SKIPPED" && call.reason === "NONEXISTENT_TIME"));

// A summary can also be asked for after the call. Whether there is text to use is checked then.
export const canCreateSummary = (call) =>
  ["COMPLETED", "FAILED"].includes(call.status) &&
  call.connectedSeconds > 0 &&
  (call.summaryStatus === "OFF" || (call.summaryStatus === "UNAVAILABLE" && call.summaryReason !== "INSUFFICIENT_CONTENT"));

function allowedActions(call, now) {
  const actions = [];
  if (isEditable(call, now)) actions.push("EDIT");
  if (UPCOMING.includes(call.status) && call.startAt > now) actions.push("SKIP");
  if (ACTIVE.includes(call.status)) actions.push("LEAVE");
  if (!ACTIVE.includes(call.status) && !UPCOMING.includes(call.status) && call.startAt <= now) actions.push("DELETE");
  if (call.summaryStatus === "READY") actions.push("VIEW_SUMMARY");
  if (call.summaryStatus === "FAILED") actions.push("RETRY_SUMMARY");
  if (canCreateSummary(call)) actions.push("CREATE_SUMMARY");
  return actions;
}

export const toCallView = (call, now) => ({
  id: call.id,
  scheduleId: call.scheduleId,
  meetingName: call.meetingName,
  localDate: call.localDate,
  startTime: call.startTime,
  endTime: call.endTime,
  timezone: call.timezone,
  startAt: call.startAt,
  endAt: call.endAt,
  timeIssue: call.timeIssue,
  status: call.status,
  reason: call.reason,
  reasonLabel: reasonLabel(call.reason),
  hasLink: call.linkCiphertext !== null,
  maskedLink: call.maskedLink,
  overrides: { link: call.linkOverridden, time: call.timeOverridden, summary: call.summaryOverridden },
  microphone: call.microphone,
  camera: call.camera,
  photoGalleryId: call.photoGalleryId,
  joinedAt: call.joinedAt,
  rejoinAt: rejoinTime(call),
  leftAt: call.leftAt,
  connectedSeconds: call.connectedSeconds,
  reconnectAttempts: call.reconnectAttempts,
  summary: {
    enabled: call.summaryEnabled,
    status: call.summaryStatus,
    reason: call.summaryReason,
    reasonLabel: reasonLabel(call.summaryReason),
  },
  allowedActions: allowedActions(call, now),
});
