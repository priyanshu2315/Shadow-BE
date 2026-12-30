import { env } from "../config/env.js";
import * as bridgeConnectionRepository from "../repositories/bridge-connection.repository.js";
import * as callRepository from "../repositories/call.repository.js";
import * as scheduleRepository from "../repositories/schedule.repository.js";
import { AppError } from "../utils/app-error.js";
import { fillLinkPattern } from "../utils/link-pattern.js";
import { maskIdentifier } from "../utils/mask.js";
import { hashToken } from "../utils/token.js";
import { TEST_AGENT_TOKEN, TEST_PASSWORDS } from "./bridge-simulation.service.js";
import { bridge } from "./bridge.service.js";
import * as outcome from "./call-outcome.service.js";
import { reasonLabel, toCallView } from "./call-view.service.js";
import { runChange } from "./change.service.js";
import * as clockService from "./clock.service.js";
import * as secretService from "./secret.service.js";

export const getConfig = () => ({
  mode: env.BRIDGE_MODE.toUpperCase(),
  isSimulation: env.BRIDGE_MODE === "simulation",
  executionEnabled: env.EXECUTION_ENABLED,
  browserConfigured: env.BRIDGE_MODE === "live" && Boolean(env.BRIDGE_UI_FILE),
  agentClaimRequired: env.BRIDGE_MODE === "live" && env.BRIDGE_REQUIRE_AGENT_CLAIM,
  bridgeOrigin: env.BRIDGE_ORIGIN,
  meetingLinkExamples: env.BRIDGE_MEETING_LINKS.map((pattern) => fillLinkPattern(pattern, "abcdabcd")),
  capabilities: bridge.capabilities,
  testAgentToken: env.BRIDGE_MODE === "simulation" ? TEST_AGENT_TOKEN : null,
  testPasswords: env.BRIDGE_MODE === "simulation" ? TEST_PASSWORDS : null,
});

export const toConnectionView = (connection) =>
  connection
    ? {
        status: connection.status,
        maskedIdentifier: connection.maskedIdentifier,
        lastVerifiedAt: connection.lastVerifiedAt,
        reason: connection.statusReason,
        reasonLabel: reasonLabel(connection.statusReason),
      }
    : { status: "NOT_CONNECTED", maskedIdentifier: null, lastVerifiedAt: null, reason: null, reasonLabel: null };

export const getCurrent = async (user) => toConnectionView(await bridgeConnectionRepository.findCurrent(user.id));

const PROBLEMS = {
  INVALID_CREDENTIALS: [422, "Bridge did not accept this employee ID or password. Check both and try again.", "BRIDGE_INVALID_CREDENTIALS"],
  VERIFICATION_REQUIRED: [422, "Bridge asks for an extra verification step. Complete it in Bridge, then test again.", "BRIDGE_VERIFICATION_REQUIRED"],
  BRIDGE_NOT_READY: [503, "Shadow could not confirm the agent identity on the Bridge page.", "BRIDGE_NOT_READY"],
  BRIDGE_UNAVAILABLE: [503, "Bridge is not available right now. Try again later.", "BRIDGE_UNAVAILABLE"],
};

export async function test(credentials) {
  const { identifier, problem } = await bridge.verifyCredentials(credentials);
  if (problem === "INVALID_CREDENTIALS" && credentials.agentToken) {
    throw new AppError(422, "Bridge did not accept the agent token. Check it and reconnect.", "BRIDGE_INVALID_CREDENTIALS");
  }
  if (problem) throw new AppError(...PROBLEMS[problem]);
  return identifier;
}

// Checks the token that is already saved and records the result. A token that Bridge no longer
// accepts is an answer, not an error; a temporary problem of Bridge changes nothing.
export async function checkSaved(user) {
  const current = await bridgeConnectionRepository.findCurrent(user.id);
  const credentials = current && (await secretService.readCredentials(current));
  if (!credentials) throw new AppError(404, "Bridge is not connected.", "BRIDGE_NOT_CONNECTED");

  const problem = await bridge.checkSession({ userId: user.id, credentials });
  if (problem && !outcome.isBridgeProblem(problem)) throw new AppError(...PROBLEMS[problem]);

  const now = await clockService.now(user.id);
  const connection = await runChange(user.id, now, async (db) => {
    const latest = await bridgeConnectionRepository.findCurrent(user.id, db);
    // Replaced or disconnected while the check was running: the result belongs to the old token.
    if (latest?.secretRef !== current.secretRef) return latest;
    const data = problem
      ? { status: "NEEDS_ATTENTION", statusReason: problem }
      : { status: "CONNECTED", statusReason: null, lastVerifiedAt: now };
    return bridgeConnectionRepository.update(latest.id, data, db);
  });
  return toConnectionView(connection);
}

// Connects, reconnects or replaces. The credentials are always checked before anything is saved.
export async function save(user, credentials) {
  const identifier = await test(credentials);
  const now = await clockService.now(user.id);
  const identifierHash = hashToken(credentials.agentToken
    ? `agent:${user.id}:${identifier}`
    : `${user.id}:${identifier.toLowerCase()}`);
  const secretRef = await secretService.save(JSON.stringify(credentials));

  let oldSecretRef;
  let connection;
  try {
    connection = await runChange(user.id, now, async (db, changes) => {
      const current = await bridgeConnectionRepository.findCurrent(user.id, db);
      const isOtherAccount = current && current.identifierHash !== identifierHash;
      if (isOtherAccount && (await callRepository.findActiveForUser(user.id, db))) {
        throw new AppError(409, "A call is running with the current Bridge account. Leave it first.", "CALL_IN_PROGRESS");
      }
      oldSecretRef = current?.secretRef;
      const data = {
        maskedIdentifier: maskIdentifier(identifier),
        identifierHash,
        secretRef,
        status: "CONNECTED",
        statusReason: null,
        lastVerifiedAt: now,
      };
      await changes.audit({ action: "BRIDGE_CONNECTED" });
      return current
        ? bridgeConnectionRepository.update(current.id, data, db)
        : bridgeConnectionRepository.create({ userId: user.id, ...data }, db);
    });
  } catch (error) {
    await secretService.remove(secretRef);
    throw error;
  }
  if (oldSecretRef) await secretService.remove(oldSecretRef);
  return toConnectionView(connection);
}

// What the user should know before replacing or disconnecting.
export async function getImpact(user) {
  const now = await clockService.now(user.id);
  const [active, counts, upcomingCalls] = await Promise.all([
    callRepository.findActiveForUser(user.id),
    scheduleRepository.countByStatus(user.id),
    callRepository.countForUser(user.id, {
      status: { in: callRepository.UPCOMING },
      startAt: { gt: now },
      schedule: { status: "SCHEDULED" },
    }),
  ]);
  return {
    activeCall: active && toCallView(active, now),
    affectedSchedules: counts.SCHEDULED ?? 0,
    upcomingCalls,
  };
}

// Ends the running call, deletes the stored secret and pauses every schedule.
export async function disconnect(user) {
  const current = await bridgeConnectionRepository.findCurrent(user.id);
  if (!current) throw new AppError(404, "Bridge is not connected.", "BRIDGE_NOT_CONNECTED");
  const now = await clockService.now(user.id);

  // The secret goes first. If the next step fails, disconnecting again finishes the job.
  if (current.secretRef) await secretService.remove(current.secretRef);

  const result = await runChange(user.id, now, async (db, changes) => {
    const active = await callRepository.findActiveForUser(user.id, db);
    if (active) {
      await bridge.leave({ call: active });
      const call = await callRepository.findWithSchedule(active.id, db);
      await outcome.closeByUser(call, { reason: "BRIDGE_DISCONNECTED", now }, changes, db);
    }
    const paused = await scheduleRepository.pauseAllScheduled(user.id, "BRIDGE_DISCONNECTED", db);
    for (const { id } of paused) changes.schedule(id, "PAUSED");
    await bridgeConnectionRepository.update(
      current.id,
      { status: "DISCONNECTED", secretRef: null, statusReason: null, disconnectedAt: now },
      db,
    );
    await changes.audit({ action: "BRIDGE_DISCONNECTED" });
    return { endedCallId: active?.id ?? null, pausedSchedules: paused.length };
  });
  return { connection: toConnectionView(null), ...result };
}
