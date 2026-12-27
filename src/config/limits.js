// Product limits from docs/PRODUCT.md, kept in one place.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const limits = Object.freeze({
  // Recurrence
  previewCalls: 5,
  rollingDays: 42,
  replenishBelowDays: 35,
  conflictHorizonDays: 400,

  // Execution
  lateStartGraceMs: 5 * MINUTE,
  linkReminderLeadMs: DAY,
  precheckLeadMs: 10 * MINUTE,
  maxAutomaticRetries: 2,
  retryDelaysMs: [30 * SECOND, 60 * SECOND],
  staleJoinMs: 2 * MINUTE,
  staleSummaryMs: 10 * MINUTE,
  minimumSummarySeconds: 60,

  // Worker
  tickEveryMs: 15 * SECOND,
  planWindowMs: 20 * SECOND,
  maintenanceEveryMs: 10 * MINUTE,
  workerSeenWithinMs: 90 * SECOND,
  workerConcurrency: 10,

  // Accounts
  verifyEmailTtlMs: DAY,
  resetPasswordTtlMs: HOUR,
  authAttemptsPerWindow: 20,
  emailRequestsPerWindow: 5,
  authWindowMs: 15 * MINUTE,

  // Simulation
  maxAdvanceMs: 31 * DAY,
});
