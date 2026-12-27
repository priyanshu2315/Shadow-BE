import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.js";
import { within } from "../utils/within.js";
import { findCode } from "./meeting-link.service.js";

// CSS selectors for the client's existing UI. Never use a page-wide text search:
// a participant's name, chat message or homepage demo could also say "Agent".
const selector = z.string().trim().min(1);
const controls = z.strictObject({
  accountPath: z.string().default("/"),
  identifier: selector, agent: selector, signedOut: selector,
  join: selector, leave: selector, joined: selector, waiting: selector,
  microphoneOff: selector, cameraOff: selector,
  muteMicrophone: selector.optional(), turnCameraOff: selector.optional(),
  denied: selector, removed: selector, ended: selector,
  notFound: selector, reconnecting: selector.optional(),
});

function loadControls() {
  if (!env.BRIDGE_UI_FILE) return null;
  try {
    const ui = controls.parse(JSON.parse(readFileSync(env.BRIDGE_UI_FILE, "utf8")));
    const url = new URL(ui.accountPath, env.BRIDGE_ORIGIN);
    if (!trusted(url) || findCode(url)) throw new Error();
    return Object.freeze(ui);
  } catch {
    throw new Error("Invalid BRIDGE_UI_FILE. See docs/BRIDGE_CHANGES.md.");
  }
}

function trusted(url) {
  return url.origin === env.BRIDGE_ORIGIN && !url.username && !url.password && url.protocol === "https:";
}

const ui = loadControls();

// Only reject unsuitable inputs here. A decoded claim is never proof of identity.
// Bridge must accept the token and show the signed-in agent in its own UI.
function currentClaims(token) {
  if (typeof token !== "string" || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  try {
    const claims = jwt.decode(token);
    if (!claims || typeof claims !== "object" || Array.isArray(claims)) return null;
    const now = Date.now() / 1000;
    if (claims.exp !== undefined && (!Number.isFinite(claims.exp) || claims.exp <= now)) return null;
    if (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now)) return null;
    return claims;
  } catch {
    return null;
  }
}

// During the Bridge rollout a token may omit the new claim. An explicit
// non-agent claim never qualifies. The visible account and agent checks always run.
export function isAgentToken(token, requireClaim = env.BRIDGE_REQUIRE_AGENT_CLAIM) {
  const claims = currentClaims(token);
  return !!claims && (claims.agent === true || (!requireClaim && claims.agent === undefined));
}

const open = async (page, url) => {
  const target = new URL(url);
  if (!trusted(target)) throw new Error("Unexpected Bridge origin");
  const response = await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: 15000 });
  if (!response?.ok() || !trusted(new URL(page.url()))) throw new Error("Bridge did not load");
};

// One snapshot so that the controls cannot come from different stages of navigation.
export async function readStatus(page) {
  if (!ui || !trusted(new URL(page.url()))) return null;
  return within(5000, page.evaluate(({ ui, origin }) => {
    if (globalThis.location.origin !== origin) return null;
    function visible(selector) {
      if (!selector) return null;
      const matches = [...globalThis.document.querySelectorAll(selector)].filter((node) =>
        node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && node.getClientRects().length);
      return matches.length === 1 ? matches[0] : null;
    }
    const identifier = visible(ui.identifier)?.textContent.trim();
    const signedOut = [...globalThis.document.querySelectorAll(ui.signedOut)].some((node) =>
      node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && node.getClientRects().length);
    const states = ["removed", "denied", "ended", "notFound", "reconnecting", "waiting", "joined", "join"];
    const state = states.find((key) => visible(ui[key]));
    return {
      account: signedOut ? "signed-out" : identifier ? "signed-in" : "unknown",
      identifier,
      room: state === "join" ? "ready" : state === "notFound" ? "not-found" : state,
      shownAs: visible(ui.agent) ? "assistant" : "unknown",
      microphone: globalThis.localStorage.getItem("micEnabled") === "false" && visible(ui.microphoneOff) ? "off" : "unknown",
      camera: globalThis.localStorage.getItem("videoEnabled") === "false" && visible(ui.cameraOff) ? "off" : "unknown",
    };
  }, { ui, origin: env.BRIDGE_ORIGIN }));
}

async function waitForStatus(page, predicate, ms = 12000) {
  const until = Date.now() + ms;
  while (Date.now() < until && !page.isClosed()) {
    const status = await readStatus(page).catch(() => null);
    if (status && predicate(status)) return status;
    await delay(200);
  }
  return null;
}

export async function verifyAgent(page, token) {
  if (!ui) return { problem: "BRIDGE_NOT_READY" };
  await open(page, new URL(ui.accountPath, env.BRIDGE_ORIGIN));
  const status = await waitForStatus(page, (s) => s.account === "signed-in" && s.shownAs === "assistant", 6000);
  if (!status) {
    const last = await readStatus(page);
    return { problem: last?.account === "signed-out" ? "INVALID_CREDENTIALS" : "BRIDGE_NOT_READY" };
  }
  const identifier = status.identifier;
  if (identifier.length > 254 || identifier.includes(token)) return { problem: "BRIDGE_NOT_READY" };
  return { identifier };
}

export function findRoomProblem(page, status, meetingUrl, identifier) {
  const actual = new URL(page.url());
  const target = new URL(meetingUrl);
  if (!trusted(actual) || !trusted(target) || !findCode(target) || findCode(actual) !== findCode(target)) {
    return "ROOM_UNCONFIRMED";
  }
  if (status.account === "signed-out") return "LOGIN_EXPIRED";
  if (status.shownAs !== "assistant" || !identifier || status.identifier !== identifier) return "ASSISTANT_NOT_SHOWN";
  if (status.microphone !== "off" || status.camera !== "off") return "MEDIA_UNCONFIRMED";
  return null;
}

const closed = { "not-found": "INVALID_LINK", ended: "INVALID_LINK", denied: "ADMISSION_DENIED", removed: "ADMISSION_DENIED" };

export async function openRoom(page, meetingUrl, identifier) {
  const url = new URL(meetingUrl);
  if (!trusted(url) || !findCode(url)) return "INVALID_LINK";
  await open(page, url);
  const status = await waitForStatus(page, (s) => (s.account === "signed-in" && s.room === "ready") || s.room in closed);
  if (!status) return (await readStatus(page))?.account === "signed-out" ? "LOGIN_EXPIRED" : "ROOM_UNCONFIRMED";
  if (status.room in closed) return closed[status.room];
  const problem = findRoomProblem(page, status, meetingUrl, identifier);
  if (problem !== "MEDIA_UNCONFIRMED") return problem;
  // Only click a verified, state-specific "turn off" control. Never toggle blindly.
  for (const [key, action] of [["microphone", ui.muteMicrophone], ["camera", ui.turnCameraOff]]) {
    if (action && status[key] !== "off" && await page.locator(action).isVisible()) {
      await page.locator(action).click({ timeout: 1500 });
    }
  }
  const muted = await waitForStatus(page, (s) => s.microphone === "off" && s.camera === "off", 1800);
  return muted ? findRoomProblem(page, muted, meetingUrl, identifier) : "MEDIA_UNCONFIRMED";
}

export async function enterRoom(page, meetingUrl, identifier, endAt) {
  const before = await readStatus(page);
  if (before?.room !== "ready" || (endAt && Date.now() >= endAt.getTime())) {
    return { state: "FAILED", reason: "ROOM_UNCONFIRMED" };
  }
  const problem = findRoomProblem(page, before, meetingUrl, identifier);
  if (problem) return { state: "FAILED", reason: problem };
  await page.locator(ui.join).click({ timeout: 1500 });
  const status = await waitForStatus(page, ({ room }) => room === "joined" || room === "waiting" || room in closed);
  if (!status) return { state: "FAILED", reason: "ROOM_UNCONFIRMED" };
  const reason = closed[status.room] ?? findRoomProblem(page, status, meetingUrl, identifier);
  if (reason) return { state: "FAILED", reason };
  return { state: status.room === "joined" ? "ADMITTED" : "WAITING" };
}

export async function leaveRoom(page) {
  const status = await readStatus(page);
  if (!["joined", "waiting"].includes(status?.room)) return;
  await page.locator(ui.leave).click({ timeout: 2000 });
  await delay(500);
}
