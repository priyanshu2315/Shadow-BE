import { setTimeout as delay } from "node:timers/promises";
import { openBrowser } from "../config/browser.js";
import { env } from "../config/env.js";
import * as groq from "../config/groq.js";
import { limits } from "../config/limits.js";
import { logger } from "../config/logger.js";
import * as callRepository from "../repositories/call.repository.js";
import { loudest } from "../utils/loudness.js";
import { within } from "../utils/within.js";
import * as bridgePage from "./bridge-page.service.js";
import * as nameSpotter from "./name-spotter.service.js";
import * as transcriber from "./transcriber.service.js";
import * as galleries from "./photo-gallery.service.js";

// Joins real Bridge meetings with one browser per call. Each session belongs to the worker
// that opened it. PostgreSQL decides whether a call may go on: every two seconds the worker
// saves "still connected" and leaves the rooms of calls that have ended there.
//
// Error messages of the browser can contain meeting links, so only their names are logged.

export const holdsSessions = true;

const sessions = new Map();
let isWatching = false;
let isStopping = false;

// ---------- Checking the sign-in ----------

let runningChecks = 0;

// Returns { identifier } when Bridge accepts the credentials, otherwise { problem }.
export async function verifyCredentials(credentials) {
  if (!env.BRIDGE_UI_FILE) return { problem: "BRIDGE_NOT_READY" };
  if (!bridgePage.isAgentToken(credentials.agentToken)) return { problem: "INVALID_CREDENTIALS" };
  if (runningChecks >= env.BRIDGE_MAX_CALLS) return { problem: "BRIDGE_UNAVAILABLE" };
  runningChecks += 1;
  let browser;
  try {
    const opened = await openBrowser(env.BRIDGE_ORIGIN, { agentToken: credentials.agentToken });
    browser = opened.browser;
    return await within(limits.signInCheckMs, bridgePage.verifyAgent(opened.page, credentials.agentToken));
  } catch (error) {
    logger.warn("Bridge sign-in could not be checked", { errorName: error.name });
    return { problem: "BRIDGE_UNAVAILABLE" };
  } finally {
    runningChecks -= 1;
    await browser?.close().catch(() => {});
  }
}

// Returns null when the saved sign-in still works, otherwise a reason.
export const checkSession = async ({ credentials }) => (await verifyCredentials(credentials)).problem ?? null;

// ---------- Entering and leaving ----------

async function closeBrowser(session) {
  session.isClosed = true;
  clearTimeout(session.deadline);
  const { browser, page } = session;
  session.browser = null;
  if (!browser) return;
  finishText(session);
  logListening(session);
  await within(4000, bridgePage.leaveRoom(page)).catch(() => {});
  await within(5000, browser.close()).catch(() => {});
}

// The last sentences are written after Shadow has left, so leaving never waits for them.
const unfinishedTexts = new Map();

function finishText({ callId, transcript, onTextSaved }) {
  if (!transcript) return;
  const work = transcript.finish().then(onTextSaved).catch(() => {});
  unfinishedTexts.set(work, callId);
  work.finally(() => unfinishedTexts.delete(work));
}

// Waits until this worker has left the call and has saved all of its text.
export async function waitForText(callId) {
  const isOpen = () => sessions.has(callId) || [...unfinishedTexts.values()].includes(callId);
  const end = Date.now() + limits.textWaitMs;
  while (isOpen() && Date.now() < end) await delay(500);
}

async function endSession(callId) {
  const session = sessions.get(callId);
  if (!session) return;
  sessions.delete(callId);
  await closeBrowser(session);
}

// Tells whether the sound of the meeting arrived and had names. What was said, and by whom, is never logged.
function logListening({ callId, listening }) {
  if (!listening) return;
  logger.info("Stopped listening", {
    callId,
    soundSeconds: Math.round(listening.samples / nameSpotter.SAMPLE_RATE),
    loudest: Number(listening.loudest.toFixed(3)),
    timesHeard: listening.timesHeard,
    speakers: listening.speakers.size,
    speakersWithName: [...listening.speakers.values()].filter(Boolean).length,
  });
}

// Passes the sound of everybody on to the name alerts, and the sound of each participant to the text.
// Returns null if neither is possible. A problem here never stops a call.
async function listen(session) {
  session.listening = { samples: 0, loudest: 0, timesHeard: 0, speakers: new Map() };
  const { listening } = session;
  const hearNames = guard(session, await listenForNames(session));
  if (transcriber.isAvailable()) session.transcript = transcriber.createTranscriber(session.callId, session.onText);
  const write = guard(session, session.transcript?.hear);
  if (!hearNames && !write) return null;
  return {
    sampleRate: nameSpotter.SAMPLE_RATE,
    speakerSource: bridgePage.speakerSource,
    hear(samples) {
      if (session.isClosed) return;
      listening.samples += samples.length;
      listening.loudest = Math.max(listening.loudest, loudest(samples));
      hearNames?.(samples);
    },
    hearSpeaker(samples, speaker) {
      if (session.isClosed) return;
      listening.speakers.set(speaker.id, Boolean(speaker.name) || listening.speakers.get(speaker.id));
      write?.(samples, speaker);
    },
  };
}

// A listener that fails once is not called again.
function guard(session, listener) {
  let isWorking = true;
  if (!listener) return null;
  return (...sound) => {
    if (!isWorking) return;
    try {
      listener(...sound);
    } catch (error) {
      isWorking = false;
      logger.warn("Listening stopped", { callId: session.callId, errorName: error.name });
    }
  };
}

// Listens for the names of the user, if there are any.
async function listenForNames(session) {
  if (!session.mentionNames.length || !nameSpotter.isAvailable()) {
    logger.info("Not listening for names", {
      callId: session.callId, hasNames: session.mentionNames.length > 0, hasModel: nameSpotter.isAvailable(),
    });
    return null;
  }
  try {
    const spotter = await nameSpotter.createSpotter(session.mentionNames, (match) => {
      session.listening.timesHeard += 1;
      if (session.isClosed || session.state !== "ADMITTED" || session.isReporting) return;
      session.isReporting = true;
      logger.info("Heard a name", { callId: session.callId });
      session
        .onMention(new Date(), match)
        .catch((error) => logger.warn("A mention was not saved", { callId: session.callId, errorName: error.name }))
        // It normally closes this session. If it could not, the next mention tries again.
        .finally(() => { session.isReporting = false; });
    });
    if (!spotter) return null;
    logger.info("Listening for names", { callId: session.callId, names: session.mentionNames.length });
    return spotter.hear;
  } catch (error) {
    logger.warn("Name alerts could not start", { callId: session.callId, errorName: error.name });
    return null;
  }
}

async function enter(session, credentials) {
  if (!bridgePage.isAgentToken(credentials.agentToken)) return { state: "FAILED", reason: "LOGIN_EXPIRED" };
  const opened = await openBrowser(env.BRIDGE_ORIGIN, {
    agentToken: credentials.agentToken, silentMicrophone: bridgePage.entersOnOpen, sound: await listen(session),
    photoGallery: session.photoGalleryId ? await galleries.read(session.userId, session.photoGalleryId) : null,
  });
  Object.assign(session, opened);
  // The call may have ended while the browser was starting.
  if (session.isClosed) {
    await opened.browser.close();
    return { state: "RETRY" };
  }
  session.step = "verify agent";
  const { identifier, problem } = await bridgePage.verifyAgent(opened.page, credentials.agentToken);
  if (problem) return { state: "FAILED", reason: problem };
  session.identifier = identifier;
  if (!bridgePage.entersOnOpen) {
    session.step = "open room";
    const roomProblem = await bridgePage.openRoom(opened.page, session.meetingUrl, identifier);
    if (roomProblem) return { state: "FAILED", reason: roomProblem };
  }
  const current = await callRepository.findById(session.callId);
  if (session.isClosed || !["JOINING", "RECONNECTING"].includes(current?.status) ||
      current.nextRetryAt || current.startAt > new Date() || current.endAt <= new Date()) {
    return { state: "FAILED", reason: "START_MISSED" };
  }
  session.step = "join";
  if (bridgePage.entersOnOpen) return bridgePage.enterByOpening(opened.page, session.meetingUrl, identifier);
  return bridgePage.enterRoom(opened.page, session.meetingUrl, identifier, current.endAt);
}

// Names are private, so only what they say about the assistant is logged.
async function logEntry({ callId, state, page, identifier }) {
  const status = await bridgePage.readStatus(page).catch(() => null);
  logger.info("Entered a Bridge room", {
    callId, state, shownAs: status?.shownAs, isExpectedAccount: status?.identifier === identifier,
  });
}

// Possible answers: ADMITTED, WAITING, RETRY (temporary problem) or FAILED with a reason.
// `onEvent` hears what happens afterwards and returns false when it does not fit yet.
// `onMention` is called when somebody seems to say one of the `mentionNames`. It leaves the call.
// `onText` saves a part of the text, `onTextSaved` hears when the session has no more.
export async function join({ call, credentials, meetingUrl, onEvent, mentionNames = [], onMention, onText, onTextSaved }) {
  if (!env.EXECUTION_ENABLED) return { state: "FAILED", reason: "EXECUTION_DISABLED" };
  await endSession(call.id);
  if (isStopping) return { state: "RETRY" };
  if (sessions.size >= env.BRIDGE_MAX_CALLS) return { state: "RETRY", reason: "WORKER_BUSY" };

  const session = {
    userId: call.userId, photoGalleryId: call.photoGalleryId,
    callId: call.id, meetingUrl, onEvent, mentionNames, onMention, onText, onTextSaved,
    state: "JOINING", step: "open browser", savedAt: new Date(),
  };
  sessions.set(call.id, session);
  // The browser must also leave if Redis stops delivering scheduled end jobs.
  session.deadline = setTimeout(() => endSession(call.id), Math.max(0, call.endAt - Date.now()));
  watch();

  const timer = setTimeout(() => closeBrowser(session), limits.joinTimeoutMs);
  let result;
  try {
    result = await enter(session, credentials);
  } catch (error) {
    logger.warn("Joining Bridge did not work", { callId: call.id, step: session.step, errorName: error.name });
    result = { state: "RETRY", reason: "BRIDGE_UNAVAILABLE" };
  } finally {
    clearTimeout(timer);
  }

  const isInside = ["ADMITTED", "WAITING"].includes(result.state) && !session.isClosed;
  if (isInside) {
    session.state = result.state;
    logEntry(session);
  } else if (sessions.get(call.id) === session) await endSession(call.id);
  else await closeBrowser(session);
  if (!isInside && ["ADMITTED", "WAITING"].includes(result.state)) result = { state: "RETRY" };
  return { ...result, at: new Date() };
}

// The old browser is closed by then, so there is never a second participant.
export const reconnect = join;

// Works in the background, because the caller holds a database lock. In another process
// (the API) there is no session; its worker notices the ended call within two seconds.
export async function leave({ call }) {
  endSession(call.id);
}

// Before the worker exits: leaves every room and lets the next worker return to it.
export async function shutdown() {
  isStopping = true;
  await Promise.all(
    [...sessions.values()].map(async (session) => {
      if (session.state === "JOINING") return closeBrowser(session);
      if (!session.pending) await finish(session, { event: "LOST" });
      await deliver(session).catch(() => {});
    }),
  );
  await within(8000, Promise.all(unfinishedTexts.keys())).catch(() => {});
}

// ---------- During the call ----------

// Closes the browser first. The event is repeated until it is saved, or the call has ended.
async function finish(session, event) {
  session.pending = { at: new Date(), ...event };
  await closeBrowser(session);
}

async function deliver(session) {
  const isSaved = await session.onEvent(session.pending);
  if (isSaved && sessions.get(session.callId) === session) sessions.delete(session.callId);
}

// What the state shown by Bridge means for a call that is waiting or admitted.
function judge({ state, page, meetingUrl, identifier }, status) {
  const isAdmitted = state === "ADMITTED";
  if (["denied", "removed", "left"].includes(status?.room)) return { event: isAdmitted ? "REMOVE" : "DENY" };
  if (status?.room === "ended") return isAdmitted ? { event: "HOST_END" } : { event: "STOP", reason: "NEVER_ADMITTED" };
  if (status?.account === "signed-out") return { event: "STOP", reason: "LOGIN_EXPIRED" };
  if (["joined", "waiting"].includes(status?.room)) {
    const problem = bridgePage.findRoomProblem(page, status, meetingUrl, identifier, isAdmitted);
    if (problem && bridgePage.isStillLoading(status) && !(status.photoVideo && isAdmitted)) return "UNCLEAR";
    if (problem) return { event: "STOP", reason: problem };
    if (status.room === "joined") return isAdmitted ? null : { event: "ADMIT" };
    return isAdmitted ? "UNCLEAR" : null;
  }
  return "UNCLEAR";
}

async function checkRoomOnce(session) {
  if (session.isChecking) return;
  session.isChecking = true;
  try {
    await checkRoom(session);
  } finally {
    session.isChecking = false;
  }
}

async function checkRoom(session) {
  if (session.pending) return deliver(session);
  if (session.state === "JOINING") return;
  let status = await bridgePage.readStatus(session.page).catch(() => null);
  if (bridgePage.entersOnOpen && session.state === "WAITING" && status?.room === "joined") {
    // The host has just admitted the assistant, so the media controls appear only now.
    await bridgePage.turnMediaOff(session.page, status).catch(() => {});
    status = await bridgePage.readStatus(session.page).catch(() => null);
  }
  if (session.isClosed) return;

  const result = judge(session, status);
  if (result === "UNCLEAR") {
    session.unclearSince ??= new Date();
    if (Date.now() - session.unclearSince < limits.unclearStateMs) return;
    await finish(session, { event: "LOST", at: session.unclearSince });
    return deliver(session);
  }
  session.unclearSince = null;
  if (result?.event === "ADMIT") {
    if (await session.onEvent({ ...result, at: new Date() })) session.state = "ADMITTED";
  } else if (result) {
    logger.info("Leaving a Bridge room", { callId: session.callId, event: result.event, reason: result.reason });
    await finish(session, result);
    await deliver(session);
  }
}

async function saveSignsOfLife() {
  const now = new Date();
  // After a long standstill of this computer another worker may own the call by now.
  for (const session of sessions.values()) {
    if (!session.pending && now - session.savedAt > limits.sessionLostMs) endSession(session.callId);
  }
  const current = [...sessions.values()];
  try {
    const running = new Set(await within(10_000, callRepository.touchSessions(current.map(({ callId }) => callId), now)));
    for (const session of current) {
      if (running.has(session.callId)) session.savedAt = now;
      else if (sessions.get(session.callId) === session) endSession(session.callId);
    }
  } catch (error) {
    logger.warn("Live sessions could not be saved", { errorName: error.name, errorCode: error.code });
    for (const session of current) {
      if (session.pending || Date.now() - session.savedAt < limits.sessionUnsavedMs) continue;
      if (session.state === "JOINING") await closeBrowser(session);
      else await finish(session, { event: "LOST", at: session.savedAt });
    }
  }
}

async function watch() {
  if (isWatching) return;
  isWatching = true;
  while (sessions.size > 0) {
    await delay(limits.sessionCheckMs);
    await saveSignsOfLife();
    await Promise.all(
      [...sessions.values()].map((session) =>
        // One slow room must not stop the signs of life of the others.
        within(15_000, checkRoomOnce(session)).catch((error) =>
          logger.warn("A live session could not be checked", { callId: session.callId, errorName: error.name }),
        ),
      ),
    );
  }
  isWatching = false;
}

// ---------- What is offered ----------

// Whether a summary can be written after a call.
export const hasCaptions = async () => transcriber.isAvailable() && groq.isConfigured;

export const capabilities = Object.freeze({
  microphone: { available: false, reason: "A cloud assistant cannot use your computer's microphone." },
  camera: { available: false, reason: "A cloud assistant cannot use your computer's camera." },
  photoAvatar: { available: true, reason: null, minPhotos: 5, maxPhotos: 7 },
  summary: !transcriber.isAvailable()
    ? { available: false, reason: "The speech model for the call text is not installed on this server." }
    : !groq.isConfigured
      ? { available: false, reason: "This server has no Groq API key yet. Set GROQ_API_KEY for the API and the worker, then recreate both." }
      : { available: true, reason: null },
  transcript: transcriber.isAvailable()
    ? { available: true, reason: null }
    : { available: false, reason: "The speech model for the call text is not installed on this server." },
  nameMentions: nameSpotter.isAvailable()
    ? { available: true, reason: null }
    : { available: false, reason: "The speech model for name alerts is not installed on this server." },
  mobileAlerts: { available: false, reason: "No approved mobile notification channel is connected." },
});
