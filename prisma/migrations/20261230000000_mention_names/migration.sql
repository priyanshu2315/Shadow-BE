-- AlterTable
ALTER TABLE "users" ADD COLUMN     "mentionNames" TEXT[] DEFAULT ARRAY[]::TEXT[];
