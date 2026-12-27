-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AuthTokenType" AS ENUM ('VERIFY_EMAIL', 'RESET_PASSWORD');

-- CreateEnum
CREATE TYPE "BridgeConnectionStatus" AS ENUM ('CONNECTED', 'NEEDS_ATTENTION', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "ScheduleType" AS ENUM ('ONE_TIME', 'RECURRING');

-- CreateEnum
CREATE TYPE "LinkMode" AS ENUM ('SAME_LINK', 'NEW_LINK_EACH_CALL');

-- CreateEnum
CREATE TYPE "ScheduleStatus" AS ENUM ('SCHEDULED', 'PAUSED', 'FINISHED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CallStatus" AS ENUM ('NEEDS_LINK', 'SCHEDULED', 'JOINING', 'WAITING_FOR_HOST', 'IN_PROGRESS', 'RECONNECTING', 'COMPLETED', 'SKIPPED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SummaryStatus" AS ENUM ('OFF', 'PENDING', 'GENERATING', 'READY', 'UNAVAILABLE', 'FAILED');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "notifyOnCompletion" BOOLEAN NOT NULL DEFAULT true,
    "notifyOnFailure" BOOLEAN NOT NULL DEFAULT true,
    "emailVerifiedAt" TIMESTAMPTZ(3),
    "disabledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "AuthTokenType" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bridge_connections" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "maskedIdentifier" TEXT NOT NULL,
    "identifierHash" TEXT NOT NULL,
    "secretRef" TEXT,
    "status" "BridgeConnectionStatus" NOT NULL,
    "statusReason" TEXT,
    "lastVerifiedAt" TIMESTAMPTZ(3) NOT NULL,
    "disconnectedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bridge_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stored_secrets" (
    "id" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_secrets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedules" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "meetingName" TEXT NOT NULL,
    "type" "ScheduleType" NOT NULL,
    "startDate" TEXT NOT NULL,
    "untilDate" TEXT,
    "weekdays" INTEGER[],
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "linkMode" "LinkMode" NOT NULL,
    "linkCiphertext" TEXT,
    "maskedLink" TEXT,
    "microphone" BOOLEAN NOT NULL DEFAULT false,
    "camera" BOOLEAN NOT NULL DEFAULT false,
    "summaryEnabled" BOOLEAN NOT NULL DEFAULT false,
    "notifyOnCompletion" BOOLEAN NOT NULL,
    "notifyOnFailure" BOOLEAN NOT NULL,
    "status" "ScheduleStatus" NOT NULL DEFAULT 'SCHEDULED',
    "pauseReason" TEXT,
    "materializedThrough" TEXT NOT NULL,
    "effectiveFrom" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calls" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "meetingName" TEXT NOT NULL,
    "localDate" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "timeIssue" TEXT,
    "linkCiphertext" TEXT,
    "maskedLink" TEXT,
    "microphone" BOOLEAN NOT NULL DEFAULT false,
    "camera" BOOLEAN NOT NULL DEFAULT false,
    "summaryEnabled" BOOLEAN NOT NULL DEFAULT false,
    "linkOverridden" BOOLEAN NOT NULL DEFAULT false,
    "timeOverridden" BOOLEAN NOT NULL DEFAULT false,
    "summaryOverridden" BOOLEAN NOT NULL DEFAULT false,
    "status" "CallStatus" NOT NULL,
    "reason" TEXT,
    "joinedAt" TIMESTAMPTZ(3),
    "leftAt" TIMESTAMPTZ(3),
    "connectedSeconds" INTEGER,
    "joinAttempts" INTEGER NOT NULL DEFAULT 0,
    "reconnectAttempts" INTEGER NOT NULL DEFAULT 0,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "nextRetryAt" TIMESTAMPTZ(3),
    "linkReminderAt" TIMESTAMPTZ(3),
    "precheckedAt" TIMESTAMPTZ(3),
    "simulatedRecovery" INTEGER,
    "summaryStatus" "SummaryStatus" NOT NULL DEFAULT 'OFF',
    "summaryReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_connections" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "connectedAt" TIMESTAMPTZ(3) NOT NULL,
    "disconnectedAt" TIMESTAMPTZ(3),

    CONSTRAINT "call_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "summaries" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "overview" TEXT NOT NULL,
    "discussionPoints" JSONB NOT NULL,
    "decisions" JSONB NOT NULL,
    "actionItems" JSONB NOT NULL,
    "mentions" JSONB NOT NULL,
    "isPartial" BOOLEAN NOT NULL DEFAULT false,
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "summaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "callId" TEXT,
    "scheduleId" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "scheduleId" TEXT,
    "callId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulation_states" (
    "userId" TEXT NOT NULL,
    "clockOffsetMs" BIGINT NOT NULL DEFAULT 0,
    "admission" TEXT NOT NULL DEFAULT 'AUTO',
    "loginState" TEXT NOT NULL DEFAULT 'VALID',
    "linkState" TEXT NOT NULL DEFAULT 'VALID',
    "mediaConfirmed" BOOLEAN NOT NULL DEFAULT true,
    "captionsAvailable" BOOLEAN NOT NULL DEFAULT true,
    "summaryOutcome" TEXT NOT NULL DEFAULT 'SUCCESS',
    "jobStatus" TEXT NOT NULL DEFAULT 'IDLE',
    "jobKind" TEXT,
    "jobTargetAt" TIMESTAMPTZ(3),
    "jobStartedAt" TIMESTAMPTZ(3),

    CONSTRAINT "simulation_states_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "worker_heartbeats" (
    "id" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "sessions_userId_idx" ON "sessions"("userId");

-- CreateIndex
CREATE INDEX "sessions_expiresAt_idx" ON "sessions"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "auth_tokens_tokenHash_key" ON "auth_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "auth_tokens_userId_type_idx" ON "auth_tokens"("userId", "type");

-- CreateIndex
CREATE INDEX "bridge_connections_userId_idx" ON "bridge_connections"("userId");

-- CreateIndex
CREATE INDEX "schedules_userId_status_idx" ON "schedules"("userId", "status");

-- CreateIndex
CREATE INDEX "schedules_status_type_materializedThrough_idx" ON "schedules"("status", "type", "materializedThrough");

-- CreateIndex
CREATE UNIQUE INDEX "schedules_userId_requestId_key" ON "schedules"("userId", "requestId");

-- CreateIndex
CREATE INDEX "calls_userId_startAt_idx" ON "calls"("userId", "startAt");

-- CreateIndex
CREATE INDEX "calls_status_startAt_idx" ON "calls"("status", "startAt");

-- CreateIndex
CREATE INDEX "calls_summaryStatus_idx" ON "calls"("summaryStatus");

-- CreateIndex
CREATE UNIQUE INDEX "calls_scheduleId_localDate_key" ON "calls"("scheduleId", "localDate");

-- CreateIndex
CREATE INDEX "call_connections_callId_idx" ON "call_connections"("callId");

-- CreateIndex
CREATE UNIQUE INDEX "summaries_callId_key" ON "summaries"("callId");

-- CreateIndex
CREATE INDEX "summaries_userId_createdAt_idx" ON "summaries"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "notifications_userId_createdAt_idx" ON "notifications"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_userId_dedupeKey_key" ON "notifications"("userId", "dedupeKey");

-- CreateIndex
CREATE INDEX "audit_events_callId_idx" ON "audit_events"("callId");

-- CreateIndex
CREATE INDEX "audit_events_scheduleId_idx" ON "audit_events"("scheduleId");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bridge_connections" ADD CONSTRAINT "bridge_connections_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_connections" ADD CONSTRAINT "call_connections_callId_fkey" FOREIGN KEY ("callId") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "summaries" ADD CONSTRAINT "summaries_callId_fkey" FOREIGN KEY ("callId") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "summaries" ADD CONSTRAINT "summaries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulation_states" ADD CONSTRAINT "simulation_states_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rules Prisma cannot express in the schema file.

-- One current Bridge connection per user.
CREATE UNIQUE INDEX "bridge_connections_one_current_per_user"
  ON "bridge_connections" ("userId") WHERE "status" <> 'DISCONNECTED';

-- One active Bridge session per user, even if two jobs run at the same moment.
CREATE UNIQUE INDEX "calls_one_active_per_user"
  ON "calls" ("userId") WHERE "status" IN ('JOINING', 'WAITING_FOR_HOST', 'IN_PROGRESS', 'RECONNECTING');
