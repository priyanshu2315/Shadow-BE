-- AlterTable
ALTER TABLE "calls" ADD COLUMN     "sessionSeenAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "deployment" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "bridgeMode" TEXT NOT NULL,

    CONSTRAINT "deployment_pkey" PRIMARY KEY ("id")
);

-- Not readable through the web API of Supabase, like every other table.
ALTER TABLE "deployment" ENABLE ROW LEVEL SECURITY;
