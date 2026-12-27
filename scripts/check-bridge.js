// Local, attended check. Never import this from the API or the worker.
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { keepMediaOff } from "../src/config/browser.js";
import { findMeetingCode, parseLinkPattern } from "../src/utils/link-pattern.js";

const origin = "https://bridge-beta.vayuz.com";
const room = parseLinkPattern(`${origin}/room?roomId={code}`);

function trusted(url) {
  return url.origin === origin && url.protocol === "https:" && !url.username && !url.password;
}

// Only emit fixed labels. The page may contain a name, a meeting title or a private URL.
// These are hints for the operator, never evidence of sign-in, mute state or admission.
const hints = [
  ["Guest option", /\b(?:join|continue) as (?:a )?guest\b/i],
  ["Sign in", /^(?:sign in|log in)$/i],
  ["Join", /^(?:join|join now|join meeting|join room)$/i],
  ["Request entry", /^(?:ask to join|request to join)$/i],
  ["Microphone control", /\b(?:mic|microphone|mute|unmute)\b/i],
  ["Camera control", /\b(?:camera|video)\b/i],
];

export async function readRoomControls(page) {
  const url = new URL(page.url());
  if (!trusted(url) || !findMeetingCode(url, room)) return null;
  const labels = [];
  for (const [label, name] of hints) {
    const control = page.getByRole("button", { name }).or(page.getByRole("link", { name }));
    if (await control.filter({ visible: true }).count()) labels.push(label);
  }
  return page.url() === url.href ? labels : null;
}

export async function openBridge(context) {
  await keepMediaOff(context, origin);
  const page = await context.newPage();
  // Keep the check in one tab. Stop on an unknown sign-in destination.
  context.on("page", (popup) => popup.close().catch(() => {}));
  await context.route("**/*", (route) => {
    const request = route.request();
    if (request.isNavigationRequest() && !trusted(new URL(request.url()))) return route.abort();
    return route.fallback();
  });
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && !trusted(new URL(frame.url()))) page.close().catch(() => {});
  });
  const response = await page.goto(origin, { waitUntil: "domcontentloaded" });
  if (!response?.ok()) throw new Error("Bridge homepage unavailable");
  return page;
}

async function main() {
  const browser = await chromium.launch({ headless: false });
  try {
    const context = await browser.newContext({ permissions: [], acceptDownloads: false, serviceWorkers: "block" });
    console.log("Sign in on the Bridge beta homepage. Enter the email OTP only in Bridge.");
    console.log("In that same tab, open your approved test room. Stop before Join.");
    console.log("Check the displayed identity and media settings yourself. Close the browser to finish.");
    const page = await openBridge(context);
    let previous = null;
    const deadline = Date.now() + 10 * 60_000;
    while (!page.isClosed() && Date.now() < deadline) {
      const labels = await readRoomControls(page);
      const report = labels && (labels.join(", ") || "No recognized controls yet");
      if (report && report !== previous) console.log("Room controls observed:", report);
      previous = report;
      await delay(750);
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    // Playwright exceptions can contain URLs and page content.
    console.error("Bridge check stopped. Verify connectivity and install Chromium with npx playwright install chromium.");
    process.exitCode = 1;
  });
}
