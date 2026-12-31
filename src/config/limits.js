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

  // Live Bridge sessions
  signInCheckMs: 18 * SECOND,
  joinTimeoutMs: 90 * SECOND,
  sessionCheckMs: 2 * SECOND,
  // How long Bridge may report no clear state before the connection counts as lost.
  unclearStateMs: 10 * SECOND,
  // A worker that cannot reach the database leaves its rooms ...
  sessionUnsavedMs: 30 * SECOND,
  // ... before another worker may take the call over.
  sessionLostMs: 60 * SECOND,
  credentialChecksPerWindow: 10,
  // After a mention Shadow leaves and joins again. The old browser needs up to 9 seconds to leave.
  rejoinSeconds: { min: 10, max: 7200, default: 120 },

  // Summaries
  staleSummaryMs: 10 * MINUTE,
  // The end of a live call: the worker leaves within seconds, then it writes the last sentences.
  summaryDelayMs: 15 * SECOND,
  textWaitMs: 6 * MINUTE,
  minimumSummarySeconds: 60,

  // Worker. The tick and the maintenance only read PostgreSQL.
  tickEveryMs: 15 * SECOND,
  planWindowMs: 20 * SECOND,
  maintenanceEveryMs: 10 * MINUTE,
  workerSeenWithinMs: 90 * SECOND,
  workerConcurrency: 10,
  // Hosted Redis counts every command, so an idle worker asks as rarely as possible. A new job
  // still wakes it at once. Keep the wait below lateStartGraceMs: if a connection dies unnoticed,
  // a call starts late by up to this time.
  queueWaitMs: 2 * MINUTE,
  // How often to look for jobs of a worker that crashed.
  stalledJobsEveryMs: 5 * MINUTE,
  redisReconnectMaxMs: 30 * SECOND,

  // Accounts
  verifyEmailTtlMs: DAY,
  resetPasswordTtlMs: HOUR,
  // The link in an email about a call, and the session it starts.
  emailLinkTtlMs: DAY,
  authAttemptsPerWindow: 20,
  emailRequestsPerWindow: 5,
  authWindowMs: 15 * MINUTE,

  // Simulation
  maxAdvanceMs: 31 * DAY,
});
