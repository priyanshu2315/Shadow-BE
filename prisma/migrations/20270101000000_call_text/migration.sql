-- CreateTable
CREATE TABLE "call_mentions" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "heardAt" TIMESTAMPTZ(3) NOT NULL,
    "name" TEXT NOT NULL,
    "heardAs" TEXT NOT NULL,

    CONSTRAINT "call_mentions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transcript_parts" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "endedAt" TIMESTAMPTZ(3) NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "transcript_parts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "call_mentions_callId_heardAt_idx" ON "call_mentions"("callId", "heardAt");

-- CreateIndex
CREATE INDEX "transcript_parts_callId_startedAt_idx" ON "transcript_parts"("callId", "startedAt");

-- AddForeignKey
ALTER TABLE "call_mentions" ADD CONSTRAINT "call_mentions_callId_fkey" FOREIGN KEY ("callId") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcript_parts" ADD CONSTRAINT "transcript_parts_callId_fkey" FOREIGN KEY ("callId") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Not readable through the web API of Supabase, like every other table.
ALTER TABLE "call_mentions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "transcript_parts" ENABLE ROW LEVEL SECURITY;
