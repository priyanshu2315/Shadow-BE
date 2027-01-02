CREATE TABLE "photo_galleries" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "frameCount" INTEGER NOT NULL,
  "frameDurationMs" INTEGER NOT NULL DEFAULT 180,
  "photosCiphertext" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "photo_galleries_userId_idx" ON "photo_galleries"("userId");
ALTER TABLE "schedules" ADD COLUMN "photoGalleryId" TEXT REFERENCES "photo_galleries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "calls" ADD COLUMN "photoGalleryId" TEXT REFERENCES "photo_galleries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "photo_galleries" ENABLE ROW LEVEL SECURITY;
