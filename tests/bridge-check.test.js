import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";
import { openBridge, readRoomControls } from "../scripts/check-bridge.js";

const skip = existsSync(chromium.executablePath()) ? false : "Install Playwright Chromium for the browser check";

test("Bridge check observes only the test room and never clicks a control", { skip }, async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: "block" });
  const origin = "https://bridge-beta.vayuz.com";
  const requests = [];
  // Intercept all requests, including the initial homepage. No external connection.
  await context.route("**/*", (route) => {
    requests.push(route.request().url());
    return route.fulfill({
      contentType: "text/html",
      body: '<button onclick="document.title=1">Join as guest</button><button hidden>Join</button>',
    });
  });
  const page = await openBridge(context);
  assert.equal(await readRoomControls(page), null);
  await page.goto(origin + "/room?roomId=one&roomId=two");
  assert.equal(await readRoomControls(page), null);
  await page.goto(origin + "/room?roomId=private");
  assert.deepEqual(await readRoomControls(page), ["Guest option"]);
  assert.equal(await page.title(), "");
  await page.setContent(`
    <button aria-label="Mute your microphone"></button>
    <button aria-label="Turn off camera"></button>
    <button onclick="document.title=1">Join now</button>
    <button>Private name</button><input value="private value">
  `);
  assert.deepEqual(await readRoomControls(page), ["Join", "Microphone control", "Camera control"]);
  assert.equal(await page.title(), "");
  const untrusted = origin + ".example.test/room?roomId=private";
  await assert.rejects(page.goto(untrusted));
  assert.equal(requests.includes(untrusted), false);
});
