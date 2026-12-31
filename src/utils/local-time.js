import { DateTime } from "luxon";

// Local dates are "YYYY-MM-DD", clock times "HH:mm", timezones IANA names.

export function isTimezone(zone) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return /^[A-Za-z]/.test(zone);
  } catch {
    return false;
  }
}

export const localDateOf = (instant, zone) => DateTime.fromJSDate(instant, { zone }).toISODate();

export const addDays = (localDate, days) =>
  DateTime.fromISO(localDate, { zone: "utc" }).plus({ days }).toISODate();

export const weekdayOf = (localDate) => DateTime.fromISO(localDate, { zone: "utc" }).weekday;

// Turns a local clock time into an instant and reports daylight saving problems.
function resolve(localDate, time, zone) {
  const wanted = DateTime.fromISO(`${localDate}T${time}`, { zone });
  // Luxon moves a clock time that was skipped by daylight saving to the next existing one.
  if (wanted.hour !== Number(time.slice(0, 2)) || wanted.minute !== Number(time.slice(3))) {
    return { instant: wanted.toJSDate(), issue: "NONEXISTENT" };
  }
  const options = wanted.getPossibleOffsets();
  // A repeated clock time always means its first occurrence.
  const first = options.reduce((a, b) => (a.toMillis() <= b.toMillis() ? a : b));
  return { instant: first.toJSDate(), issue: options.length > 1 ? "AMBIGUOUS" : null };
}

export function resolveCallTimes({ localDate, startTime, endTime, timezone }) {
  const start = resolve(localDate, startTime, timezone);
  const end = resolve(localDate, endTime, timezone);
  const issues = [start.issue, end.issue];
  const timeIssue = issues.includes("NONEXISTENT") ? "NONEXISTENT" : issues.includes("AMBIGUOUS") ? "AMBIGUOUS" : null;
  return { startAt: start.instant, endAt: end.instant, timeIssue };
}

const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const formatDate = (localDate) =>
  DateTime.fromISO(localDate, { zone: "utc", locale: "en-GB" }).toFormat("d LLLL yyyy");

// "10:05 AM"
export const formatClockTime = (instant, zone) =>
  DateTime.fromJSDate(instant, { zone, locale: "en-US" }).toFormat("h:mm a");

export function formatTimeRange({ localDate, startTime, endTime, timezone }) {
  const start = DateTime.fromISO(`${localDate}T${startTime}`, { zone: "utc", locale: "en-US" });
  const end = DateTime.fromISO(`${localDate}T${endTime}`, { zone: "utc", locale: "en-US" });
  const sameHalf = start.toFormat("a") === end.toFormat("a");
  // Intl knows "IST" only for Indian English; other zones read best in US English.
  const locale = timezone === "Asia/Kolkata" || timezone === "Asia/Calcutta" ? "en-IN" : "en-US";
  const zone = DateTime.fromISO(`${localDate}T${startTime}`, { zone: timezone, locale }).offsetNameShort;
  return `${start.toFormat(sameHalf ? "h:mm" : "h:mm a")}–${end.toFormat("h:mm a")} ${zone}`;
}

export function describeWeekdays(weekdays) {
  const days = [...weekdays].sort((a, b) => a - b);
  if (days.length === 7) return "day";
  if (days.join() === "1,2,3,4,5") return "Monday to Friday";
  const names = days.map((day) => WEEKDAY_NAMES[day - 1]);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
