// An attended preview or a 30-second agent call in an approved test room.
// Does not change the database or use the worker queue.
import { setTimeout as delay } from "node:timers/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { openBrowser } from "../src/config/browser.js";
import { env } from "../src/config/env.js";
import * as bridge from "../src/services/bridge-page.service.js";
import { protect } from "../src/services/meeting-link.service.js";

const preview = process.argv.includes("--preview");
const preflight = process.argv.includes("--preflight");
const beta = "https://bridge-beta.vayuz.com";
const origin = preview ? beta : env.BRIDGE_ORIGIN;
const stop = (message) => {
  console.error("STOPPED", message);
  process.exitCode = 1;
};

async function askHidden(prompt) {
  if (!process.stdin.isTTY) return "";
  process.stdout.write(prompt);
  const output = new Writable({ write(_data, _encoding, done) { done(); } });
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  try {
    return (await terminal.question("")).trim();
  } finally {
    terminal.close();
    process.stdout.write("\n");
  }
}

async function check(page, agentToken, link) {
  const { identifier, problem } = await bridge.verifyAgent(page, agentToken);
  if (problem) return problem;
  console.log("Bridge displayed the signed-in agent.");
  let result;
  if (bridge.entersOnOpen) {
    if (preflight) return "This Bridge enters a room as soon as it opens, so there is no preflight for it.";
    result = await bridge.enterByOpening(page, link, identifier);
  } else {
    const roomProblem = await bridge.openRoom(page, link, identifier);
    if (roomProblem) return roomProblem;
    console.log("Test room, agent identity, microphone off and camera off confirmed.");
    if (preflight) {
      console.log("Preflight complete. No entry requested.");
      return;
    }
    result = await bridge.enterRoom(page, link, identifier);
  }
  if (result.state === "FAILED") return result.reason;

  let joinedAt = null;
  const deadline = Date.now() + 120000;
  while (true) {
    const status = await bridge.readStatus(page);
    if (!["waiting", "joined"].includes(status?.room)) return "Unexpected room state";
    const reason = bridge.findRoomProblem(page, status, link, identifier, Boolean(joinedAt));
    if (reason && !bridge.isStillLoading(status)) return reason;
    if (status.room === "joined" && !reason && !joinedAt) {
      joinedAt = Date.now();
      console.log("Admitted. Check the agent label from a second account. Leaving in 30 seconds.");
    }
    if (joinedAt && status.room !== "joined") return "Connection lost";
    if (joinedAt && Date.now() - joinedAt >= 30000) break;
    if (!joinedAt && Date.now() >= deadline) return "Admission timed out";
    await delay(1000);
  }
  await bridge.leaveRoom(page);
  const after = await bridge.readStatus(page).catch(() => null);
  if (["joined", "waiting"].includes(after?.room)) return "Still in the room";
  console.log("Leave requested. Confirm the participant disappeared on the second account.");
}

async function run() {
  if (origin !== beta) return stop("Set BRIDGE_ORIGIN to the approved Bridge beta origin.");
  if (!preview && !env.BRIDGE_UI_FILE) return stop("Configure BRIDGE_UI_FILE first. See docs/BRIDGE_CHANGES.md.");
  const developmentPreview = preview && env.NODE_ENV === "development";
  const prompt = developmentPreview ? "Bridge test token (hidden): " : "Bridge agent JWT (hidden): ";
  const input = env.BRIDGE_TEST_AGENT_TOKEN || await askHidden(prompt);
  // The attended preview leaves token validation to Bridge. Strip only common
  // clipboard wrappers, without decoding or re-encoding the token itself.
  const agentToken = developmentPreview
    ? input.trim().replace(/^Bearer\s+/i, "").replace(/^(['"])(.*)\1$/, "$2").trim()
    : input;
  if (developmentPreview) {
    if (!agentToken) return stop("No token received. Run npm run bridge:preview in an interactive terminal and paste your test token.");
    console.log("Development preview only. Your account may appear as a regular participant. Stop before Join.");
  } else if (!bridge.isAgentToken(agentToken)) {
    return stop(env.BRIDGE_REQUIRE_AGENT_CLAIM
      ? "Expected an unexpired Bridge JWT with agent set to true."
      : "Expected a current Bridge agent JWT. Explicit non-agent tokens are refused.");
  }
  const link = env.BRIDGE_TEST_LINK || await askHidden("Approved Bridge test room URL (hidden): ");
  try {
    protect(link);
    if (new URL(link).origin !== origin) throw new Error();
  } catch {
    return stop("Use an approved Bridge test room URL matching BRIDGE_MEETING_LINKS.");
  }
  const { browser, page } = await openBrowser(origin, { agentToken, headless: !preview, allowPreviewTab: preview, silentMicrophone: !preview && bridge.entersOnOpen });
  try {
    if (preview) {
      console.log("The first tab shows the account and the second shows the test room. Shadow will not click Join.");
      console.log("Some Bridge rooms are entered as soon as they open. Use an empty test room.");
      console.log("Close the window to finish. This preview expires in ten minutes.");
      await page.goto(origin, { waitUntil: "domcontentloaded" });
      const room = await page.context().newPage();
      await room.goto(link, { waitUntil: "domcontentloaded" });
      await room.waitForEvent("close", { timeout: 600000 }).catch(() => {});
    } else {
      const problem = await check(page, agentToken, link);
      if (problem) stop(problem);
    }
  } finally {
    if (!preview && !preflight) await bridge.leaveRoom(page).catch(() => {});
    await browser.close();
  }
}

// Never output Playwright exception messages, page content, meeting links or tokens.
run().catch(() => stop("Could not complete the browser check. Verify the browser installation and Bridge availability."));
