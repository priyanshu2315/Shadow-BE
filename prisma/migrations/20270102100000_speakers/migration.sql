-- AlterTable
ALTER TABLE "transcript_parts" ADD COLUMN     "speaker" TEXT;

-- AlterTable
ALTER TABLE "summaries" ADD COLUMN     "speakers" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "topics" JSONB NOT NULL DEFAULT '[]';
