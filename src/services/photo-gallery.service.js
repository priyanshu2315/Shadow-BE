import { chromium } from "playwright";
import { prisma } from "../config/database.js";
import { env } from "../config/env.js";
import { withUserLock } from "../repositories/transaction.repository.js";
import { AppError } from "../utils/app-error.js";
import { encrypt, decrypt } from "../utils/encryption.js";
import { within } from "../utils/within.js";

const metadata = { id: true, name: true, frameCount: true, frameDurationMs: true, createdAt: true };
const invalidPhoto = () => new AppError(422, "Use valid JPEG photos no larger than 1280 × 720. The photo studio resizes them automatically.", "INVALID_PHOTO");

// Check dimensions before asking a decoder to allocate a bitmap.
function checkJpeg(source) {
  const bytes = Buffer.from(source.split(",")[1], "base64");
  if (bytes[0] !== 255 || bytes[1] !== 216) throw invalidPhoto();
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset++] !== 255) throw invalidPhoto();
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 218 || marker === 217) break;
    if (offset + 2 > bytes.length) throw invalidPhoto();
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) throw invalidPhoto();
    if ([192, 194].includes(marker)) {
      if (length < 8) throw invalidPhoto();
      const height = bytes.readUInt16BE(offset + 3);
      const width = bytes.readUInt16BE(offset + 5);
      if (!width || !height || width > 1280 || height > 720) throw invalidPhoto();
      return;
    }
    offset += length;
  }
  throw invalidPhoto();
}

let processing = 0;
async function normalize(photos) {
  photos.forEach(checkJpeg);
  if (processing >= 2) throw new AppError(503, "Photo processing is busy. Try again shortly.", "PHOTO_PROCESSING_BUSY");
  processing++;
  let browser;
  try {
    browser = await chromium.launch({ channel: "chromium", headless: true });
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.abort());
    return await within(15_000, page.evaluate(async (photos) => {
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext("2d");
      const results = [];
      for (const source of photos) {
        const image = new globalThis.Image();
        image.src = source;
        await image.decode();
        const scale = Math.max(640 / image.width, 360 / image.height);
        ctx.drawImage(image, (640 - image.width * scale) / 2, (360 - image.height * scale) / 2, image.width * scale, image.height * scale);
        results.push(canvas.toDataURL("image/jpeg", 0.85));
      }
      return results;
    }, photos));
  } catch {
    throw invalidPhoto();
  } finally {
    await browser?.close().catch(() => {});
    processing--;
  }
}

export const list = (userId) => prisma.photoGallery.findMany({ where: { userId }, select: metadata, orderBy: { createdAt: "desc" } });

export async function requireGallery(userId, id, db = prisma) {
  if (!id) return null;
  const gallery = await db.photoGallery.findFirst({ where: { id, userId }, select: metadata });
  if (!gallery) throw new AppError(404, "Photo gallery not found.", "NOT_FOUND");
  return gallery;
}

export async function read(userId, id) {
  const gallery = await prisma.photoGallery.findFirst({ where: { id, userId } });
  if (!gallery) throw new AppError(404, "Photo gallery not found.", "NOT_FOUND");
  const { photosCiphertext, userId: _owner, ...view } = gallery;
  return { ...view, photos: JSON.parse(decrypt(photosCiphertext, env.ENCRYPTION_KEY)) };
}

export async function create(userId, input) {
  if (await prisma.photoGallery.count({ where: { userId } }) >= 20) {
    throw new AppError(422, "You can save up to 20 galleries.", "GALLERY_LIMIT");
  }
  const photos = await normalize(input.photos);
  return withUserLock(userId, async (db) => {
    if (await db.photoGallery.count({ where: { userId } }) >= 20) {
      throw new AppError(422, "You can save up to 20 galleries.", "GALLERY_LIMIT");
    }
    return db.photoGallery.create({ data: {
      userId, name: input.name, frameCount: photos.length, frameDurationMs: input.frameDurationMs,
      photosCiphertext: encrypt(JSON.stringify(photos), env.ENCRYPTION_KEY),
    }, select: metadata });
  });
}

export const remove = (userId, id) => withUserLock(userId, async (db) => {
  await requireGallery(userId, id, db);
  const used = await db.schedule.count({ where: { photoGalleryId: id } }) + await db.call.count({ where: { photoGalleryId: id } });
  if (used) throw new AppError(409, "This gallery is used by a schedule or call. Remove those references and their history first.", "GALLERY_IN_USE");
  await db.photoGallery.delete({ where: { id } });
});
