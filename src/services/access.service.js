import { AppError } from "../utils/app-error.js";

// The one place that answers "may this user see this record?".
// A record of someone else looks exactly like a missing one.
export function requireOwned(user, record, label) {
  if (!record || record.userId !== user.id) {
    throw new AppError(404, `${label} not found.`, "NOT_FOUND");
  }
  return record;
}

