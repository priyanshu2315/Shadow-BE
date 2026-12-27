import { limits } from "../config/limits.js";
import * as callRepository from "../repositories/call.repository.js";
import * as simulationRepository from "../repositories/simulation.repository.js";
import { AppError } from "../utils/app-error.js";
import * as accessService from "./access.service.js";
import * as callExecutionService from "./call-execution.service.js";
import { toCallView } from "./call-view.service.js";
import * as clockService from "./clock.service.js";
import * as simulationJobService from "./simulation-job.service.js";

// The demo tools of one user. They never affect another account.

const toView = (state) => {
  const offset = Number(state.clockOffsetMs);
  return {
    now: new Date(Date.now() + offset),
    clockOffsetMinutes: Math.round(offset / 60_000),
    settings: {
      admission: state.admission,
      loginState: state.loginState,
      linkState: state.linkState,
      mediaConfirmed: state.mediaConfirmed,
      captionsAvailable: state.captionsAvailable,
      summaryOutcome: state.summaryOutcome,
    },
    job: { status: state.jobStatus, kind: state.jobKind, targetAt: state.jobTargetAt },
  };
};

export const get = async (user) => toView(await simulationRepository.find(user.id));

export const updateSettings = async (user, settings) => toView(await simulationRepository.update(user.id, settings));

// The record says RUNNING first, then the worker does the work (docs: Background jobs).
async function startJob(user, data) {
  const state = await simulationRepository.claimJob(user.id, { ...data, jobStartedAt: new Date() });
  if (!state) throw new AppError(409, "The simulation is still working on the last request.", "SIMULATION_BUSY");
  const queued = await simulationJobService.queueJob(state);
  if (!queued) {
    await simulationRepository.update(user.id, { jobStatus: "FAILED" });
    throw new AppError(503, "The background worker cannot be reached. Try again soon.", "SERVICE_DEGRADED");
  }
  return toView(state);
}

export async function advanceClock(user, { minutes, to }) {
  const now = await clockService.now(user.id);
  const target = to ? new Date(to) : new Date(now.getTime() + minutes * 60_000);
  if (target <= now) throw new AppError(422, "The demo clock can only move forward.", "CLOCK_BACKWARDS");
  if (target - now > limits.maxAdvanceMs) {
    throw new AppError(422, "The demo clock can move at most 31 days at a time.", "CLOCK_TOO_FAR");
  }
  return startJob(user, { jobKind: "ADVANCE", jobTargetAt: target });
}

export const reset = (user, { withDemoData }) =>
  startJob(user, { jobKind: withDemoData ? "RESET_WITH_DEMO" : "RESET_EMPTY", jobTargetAt: null });

export async function sendCallEvent(user, callId, input) {
  const call = accessService.requireOwned(user, await callRepository.findById(callId), "Call");
  const now = await clockService.now(user.id);
  if (!(await callExecutionService.handleBridgeEvent(call, input, now))) {
    throw new AppError(409, "This event does not fit the current state of the call.", "INVALID_CALL_STATE");
  }
  return toCallView(await callRepository.findById(callId), now);
}
