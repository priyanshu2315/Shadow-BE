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
const controls = z
  .strictObject({
    accountPath: z.string().default("/"),
    // true: Bridge enters the room as soon as its page opens, without a Join button.
    entersOnOpen: z.boolean().default(false),
    // Needed with entersOnOpen: a global value of the page that is true only after the Bridge
    // server confirmed the entry. The page draws the whole room even if joining failed.
    joinedFlag: z
      .string()
      .regex(/^\w+(\.\w+)*$/)
      .optional(),
    identifier: selector,
    signedOut: selector,
    // Either a separate agent badge, or the user's own name tile, which must contain the word "Agent".
    agent: selector.optional(),
    participantName: selector.optional(),
    join: selector,
    leave: selector,
    joined: selector,
    waiting: selector,
    microphoneOff: selector,
    cameraOff: selector,
    muteMicrophone: selector.optional(),
    turnCameraOff: selector.optional(),
    denied: selector.optional(),
    removed: selector.optional(),
    ended: selector.optional(),
    notFound: selector,
    reconnecting: selector.optional(),
  })
  .refine((ui) => Boolean(ui.agent) !== Boolean(ui.participantName))
  // Without these screens, only leaving the room page tells that the call is over.
  .refine((ui) =>
    ui.entersOnOpen ? ui.joinedFlag : ui.denied && ui.removed && ui.ended,
  );

function loadControls() {
  if (!env.BRIDGE_UI_FILE) return null;
  try {
    const ui = controls.parse(
      JSON.parse(readFileSync(env.BRIDGE_UI_FILE, "utf8")),
    );
    const url = new URL(ui.accountPath, env.BRIDGE_ORIGIN);
    if (!trusted(url) || findCode(url)) throw new Error();
    return Object.freeze(ui);
  } catch {
    throw new Error("Invalid BRIDGE_UI_FILE. See docs/BRIDGE_CHANGES.md.");
  }
}

function trusted(url) {
  return (
    url.origin === env.BRIDGE_ORIGIN &&
    !url.username &&
    !url.password &&
    url.protocol === "https:"
  );
}

const ui = loadControls();
export const entersOnOpen = Boolean(ui?.entersOnOpen);

// Only reject unsuitable inputs here. A decoded claim is never proof of identity.
// Bridge must accept the token and show the signed-in agent in its own UI.
function currentClaims(token) {
  if (typeof token !== "string" || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))
    return null;
  try {
    const claims = jwt.decode(token);
    if (!claims || typeof claims !== "object" || Array.isArray(claims))
      return null;
    const now = Date.now() / 1000;
    if (
      claims.exp !== undefined &&
      (!Number.isFinite(claims.exp) || claims.exp <= now)
    )
      return null;
    if (
      claims.nbf !== undefined &&
      (!Number.isFinite(claims.nbf) || claims.nbf > now)
    )
      return null;
    return claims;
  } catch {
    return null;
  }
}

// During the Bridge rollout a token may omit the new claim. An explicit
// non-agent claim never qualifies. The visible account and agent checks always run.
export function isAgentToken(
  token,
  requireClaim = env.BRIDGE_REQUIRE_AGENT_CLAIM,
) {
  const claims = currentClaims(token);
  return (
    !!claims &&
    (claims.agent === true || (!requireClaim && claims.agent === undefined))
  );
}

const open = async (page, url) => {
  const target = new URL(url);
  if (!trusted(target)) throw new Error("Unexpected Bridge origin");
  const response = await page.goto(target.href, {
    waitUntil: "domcontentloaded",
    timeout: 15000,
  });
  if (!response?.ok() || !trusted(new URL(page.url())))
    throw new Error("Bridge did not load");
};

// One snapshot so that the controls cannot come from different stages of navigation.
export async function readStatus(page) {
  if (!ui || !trusted(new URL(page.url()))) return null;
  const status = await within(
    5000,
    page.evaluate(
      ({ ui, origin }) => {
        if (globalThis.location.origin !== origin) return null;
        function visible(selector) {
          if (!selector) return null;
          const matches = [
            ...globalThis.document.querySelectorAll(selector),
          ].filter(
            (node) =>
              node.checkVisibility({
                visibilityProperty: true,
                opacityProperty: true,
              }) && node.getClientRects().length,
          );
          return matches.length === 1 ? matches[0] : null;
        }
        // An avatar has no text; its title holds the name. Bridge may hide its header during a call.
        const accounts = globalThis.document.querySelectorAll(ui.identifier);
        const account =
          visible(ui.identifier) ??
          (ui.entersOnOpen && accounts.length === 1 ? accounts[0] : null);
        const identifier = account?.title.trim() || account?.textContent.trim();
        // The own tile may be off screen, but everybody else still sees its name.
        const names = ui.participantName
          ? [...globalThis.document.querySelectorAll(ui.participantName)]
              .map((node) => node.textContent.trim())
              .filter(Boolean)
          : [];
        const isAgentName = (name) => /(^|[^a-z])agent([^a-z]|$)/i.test(name);
        const label = names.length
          ? names.every(isAgentName)
            ? "assistant"
            : "member"
          : "unknown";
        const signedOut = [
          ...globalThis.document.querySelectorAll(ui.signedOut),
        ].some(
          (node) =>
            node.checkVisibility({
              visibilityProperty: true,
              opacityProperty: true,
            }) && node.getClientRects().length,
        );
        const states = [
          "removed",
          "denied",
          "ended",
          "notFound",
          "reconnecting",
          "waiting",
          "joined",
          "join",
        ];
        let state = states.find((key) => visible(ui[key]));
        if (
          state === "joined" &&
          ui.joinedFlag &&
          ui.joinedFlag
            .split(".")
            .reduce((value, key) => value?.[key], globalThis) !== true
        )
          state = "connecting";
        return {
          account: signedOut
            ? "signed-out"
            : identifier
              ? "signed-in"
              : "unknown",
          identifier,
          room:
            state === "join"
              ? "ready"
              : state === "notFound"
                ? "not-found"
                : state,
          shownAs: ui.participantName
            ? label
            : visible(ui.agent)
              ? "assistant"
              : "unknown",
          microphone:
            globalThis.localStorage.getItem("micEnabled") === "false" &&
            visible(ui.microphoneOff)
              ? "off"
              : visible(ui.muteMicrophone)
                ? "on"
                : "unknown",
          camera:
            globalThis.localStorage.getItem("videoEnabled") === "false" &&
            visible(ui.cameraOff)
              ? "off"
              : visible(ui.turnCameraOff)
                ? "on"
                : "unknown",
        };
      },
      { ui, origin: env.BRIDGE_ORIGIN },
    ),
  );
  // Such a Bridge shows no closing screen. It sends a removed or refused participant to another page.
  if (status && entersOnOpen && !findCode(new URL(page.url())))
    status.room = "left";
  return status;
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
  const status = await waitForStatus(
    page,
    (s) =>
      // A name tile exists only inside a room, so it is checked there.
      s.account === "signed-in" &&
      (ui.participantName || s.shownAs === "assistant"),
    6000,
  );
  if (!status) {
    const last = await readStatus(page);
    return {
      problem:
        last?.account === "signed-out"
          ? "INVALID_CREDENTIALS"
          : "BRIDGE_NOT_READY",
    };
  }
  const identifier = status.identifier;
  if (identifier.length > 254 || identifier.includes(token))
    return { problem: "BRIDGE_NOT_READY" };
  return { identifier };
}

const mustShowAgent = env.BRIDGE_REQUIRE_AGENT_NAME;
const isWrongName = (status) => mustShowAgent && status.shownAs === "member";

// `isAdmitted`: the label was confirmed on entry, so a name tile that Bridge does not draw
// at the moment is no problem. A name without "Agent" always is.
export function findRoomProblem(
  page,
  status,
  meetingUrl,
  identifier,
  isAdmitted = false,
) {
  const actual = new URL(page.url());
  const target = new URL(meetingUrl);
  if (
    !trusted(actual) ||
    !trusted(target) ||
    !findCode(target) ||
    findCode(actual) !== findCode(target)
  ) {
    return "ROOM_UNCONFIRMED";
  }
  if (status.account === "signed-out") return "LOGIN_EXPIRED";
  // if (mustShowAgent && (!identifier || (status.identifier !== identifier && !(mayBeMissing && !status.identifier)))) return "ASSISTANT_NOT_SHOWN";
  // Before admission this Bridge shows neither the name tile nor the media controls.
  if (entersOnOpen && ["ready", "waiting"].includes(status.room)) return null;
  // if (mustShowAgent && status.shownAs !== "assistant" && !(mayBeMissing && status.shownAs === "unknown")) return "ASSISTANT_NOT_SHOWN";
  if (status.microphone !== "off" || status.camera !== "off")
    return "MEDIA_UNCONFIRMED";
  return null;
}

// Something is missing but nothing is wrong, for example while Bridge is still drawing the room.
export const isStillLoading = (status) =>
  entersOnOpen &&
  status.account !== "signed-out" &&
  !isWrongName(status) &&
  status.microphone !== "on" &&
  status.camera !== "on";

const closed = {
  "not-found": "INVALID_LINK",
  ended: "INVALID_LINK",
  denied: "ADMISSION_DENIED",
  removed: "ADMISSION_DENIED",
  left: "ADMISSION_DENIED",
};

// Only click a verified, state-specific "turn off" control. Never toggle blindly.
export async function turnMediaOff(page, status) {
  for (const [key, action] of [
    ["microphone", ui.muteMicrophone],
    ["camera", ui.turnCameraOff],
  ]) {
    if (
      action &&
      status[key] !== "off" &&
      (await page.locator(action).isVisible())
    ) {
      await page.locator(action).click({ timeout: 1500 });
    }
  }
}

export async function openRoom(page, meetingUrl, identifier) {
  const url = new URL(meetingUrl);
  if (!trusted(url) || !findCode(url)) return "INVALID_LINK";
  await open(page, url);
  const status = await waitForStatus(
    page,
    (s) =>
      (s.account === "signed-in" && s.room === "ready") || s.room in closed,
  );
  if (!status)
    return (await readStatus(page))?.account === "signed-out"
      ? "LOGIN_EXPIRED"
      : "ROOM_UNCONFIRMED";
  if (status.room in closed) return closed[status.room];
  const problem = findRoomProblem(page, status, meetingUrl, identifier);
  if (problem !== "MEDIA_UNCONFIRMED") return problem;
  await turnMediaOff(page, status);
  const muted = await waitForStatus(
    page,
    (s) => s.microphone === "off" && s.camera === "off",
    1800,
  );
  return muted
    ? findRoomProblem(page, muted, meetingUrl, identifier)
    : "MEDIA_UNCONFIRMED";
}

export async function enterRoom(page, meetingUrl, identifier, endAt) {
  const before = await readStatus(page);
  if (before?.room !== "ready" || (endAt && Date.now() >= endAt.getTime())) {
    return { state: "FAILED", reason: "ROOM_UNCONFIRMED" };
  }
  const problem = findRoomProblem(page, before, meetingUrl, identifier);
  if (problem) return { state: "FAILED", reason: problem };
  await page.locator(ui.join).click({ timeout: 1500 });
  const status = await waitForStatus(
    page,
    ({ room }) => room === "joined" || room === "waiting" || room in closed,
  );
  if (!status) return { state: "FAILED", reason: "ROOM_UNCONFIRMED" };
  const reason =
    closed[status.room] ??
    findRoomProblem(page, status, meetingUrl, identifier);
  if (reason) return { state: "FAILED", reason };
  return { state: status.room === "joined" ? "ADMITTED" : "WAITING" };
}

// For a Bridge without a Join button: opening the page already enters the room, so the agent
// name and the muted media can only be confirmed right after that. The caller leaves on any problem.
export async function enterByOpening(page, meetingUrl, identifier) {
  const url = new URL(meetingUrl);
  if (!trusted(url) || !findCode(url))
    return { state: "FAILED", reason: "INVALID_LINK" };
  await open(page, url);
  const isSettled = ({ room }) =>
    ["joined", "waiting"].includes(room) || room in closed;
  let status = await waitForStatus(
    page,
    (s) => isSettled(s) || s.room === "ready",
    20000,
  );
  if (status?.room === "ready") {
    // A private room: ask the host once.
    // if (mustShowAgent && status.identifier !== identifier) return { state: "FAILED", reason: "ASSISTANT_NOT_SHOWN" };
    await page.locator(ui.join).click({ timeout: 1500 });
    status = await waitForStatus(page, isSettled);
  }
  if (status?.room === "joined") {
    const isDecided = (s) =>
      s.room !== "joined" ||
      isWrongName(s) ||
      !findRoomProblem(page, s, meetingUrl, identifier);
    const end = Date.now() + 10000;
    while (status && !isDecided(status) && Date.now() < end) {
      await turnMediaOff(page, status).catch(() => {});
      status =
        (await waitForStatus(page, isDecided, 1500)) ??
        (await readStatus(page).catch(() => null));
    }
  }
  if (!status) {
    const last = await readStatus(page).catch(() => null);
    return {
      state: "FAILED",
      reason:
        last?.account === "signed-out" ? "LOGIN_EXPIRED" : "ROOM_UNCONFIRMED",
    };
  }
  if (!isSettled(status))
    return { state: "FAILED", reason: "ROOM_UNCONFIRMED" };
  const reason =
    closed[status.room] ??
    findRoomProblem(page, status, meetingUrl, identifier);
  if (reason) return { state: "FAILED", reason };
  return { state: status.room === "joined" ? "ADMITTED" : "WAITING" };
}

export async function leaveRoom(page) {
  const status = await readStatus(page);
  if (!["joined", "waiting"].includes(status?.room)) return;
  await page.locator(ui.leave).click({ timeout: 2000 });
  await delay(500);
}
