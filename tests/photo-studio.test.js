import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chromium } from "playwright";
import { baseUrl, createUser, prisma, stop } from "./helpers.js";
import { makePhotos } from "./photo-fixture.js";

after(stop);

test("studio captures, uploads, reorders, saves, previews and selects a gallery in a schedule", { timeout: 60_000 }, async () => {
  const user = await createUser();
  const photos = await makePhotos();
  const browser = await chromium.launch({ channel: "chromium", headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  try {
    const context = await browser.newContext({ permissions: ["camera"] });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${baseUrl}/photo-studio/`);
    await page.locator("#email").fill(user.email);
    await page.locator("#password").fill(user.password);
    await page.locator("#login-form button").click();
    await page.waitForFunction(() => document.getElementById("message").textContent.startsWith("Ready."));
    await page.locator("#start-camera").click();
    await page.waitForFunction(() => !document.getElementById("capture").disabled);
    await page.locator("#capture").click();
    assert.equal(await page.locator(".frame").count(), 1);
    await page.evaluate(() => { globalThis.capturedTrack = document.getElementById("camera").srcObject.getVideoTracks()[0]; });
    await page.locator("#stop-camera").click();
    assert.equal(await page.evaluate(() => globalThis.capturedTrack.readyState), "ended");
    await page.locator("#upload").setInputFiles(photos.map((photo, index) => ({ name: `${index}.jpg`, mimeType: "image/jpeg", buffer: Buffer.from(photo.split(",")[1], "base64") })));
    await page.waitForFunction(() => document.querySelectorAll(".frame").length === 6);
    const first = await page.locator(".frame img").first().getAttribute("src");
    await page.getByRole("button", { name: "Move photo 1 later", exact: true }).click();
    assert.equal(await page.locator(".frame img").nth(1).getAttribute("src"), first);
    await page.locator(".frame").nth(1).getByText("Remove", { exact: true }).click();
    assert.equal(await page.locator(".frame").count(), 5);
    await page.locator("#gallery-name").fill("Office");
    await page.locator("#gallery-form button[type=submit]").click();
    await page.waitForFunction(() => document.getElementById("message").textContent.includes("Office saved"));
    const galleryId = await page.locator("#schedule-gallery").inputValue();
    assert.ok(galleryId);
    await page.locator("#play").click();
    await page.waitForFunction(() => {
      const pixel = document.getElementById("preview").getContext("2d").getImageData(20, 20, 1, 1).data;
      return pixel[0] > 180 || pixel[1] > 180 || pixel[2] > 180;
    });
    await page.locator("#meeting-name").fill("Photo test");
    await page.locator("#meeting-url").fill("https://meet.example.test/m/photo-test");
    await page.locator("#start-date").fill("2027-01-04");
    await page.locator("#start-time").fill("10:00");
    await page.locator("#end-time").fill("10:30");
    await page.locator("#schedule-form button[type=submit]").click();
    await page.waitForFunction(() => document.getElementById("message").textContent.startsWith("Schedule saved"));
    const schedule = await prisma.schedule.findFirst({ where: { userId: user.id } });
    assert.equal(schedule.photoGalleryId, galleryId);
    assert.equal((await prisma.call.findFirst({ where: { scheduleId: schedule.id } })).photoGalleryId, galleryId);
    assert.deepEqual(errors, []);
    await page.locator("#logout").click();
    await page.waitForFunction(() => !document.getElementById("signin").hidden);
    assert.equal(await page.locator(".frame").count(), 0);
  } finally { await browser.close(); }
});
