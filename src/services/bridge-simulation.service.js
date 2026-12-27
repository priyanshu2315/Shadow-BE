import * as simulationRepository from "../repositories/simulation.repository.js";

// A stand-in for Bridge. It never opens a network connection.
// The settings come from the simulation tools (PATCH /api/simulation).

export const TEST_PASSWORDS = Object.freeze({
  valid: "bridge-demo",
  verificationRequired: "bridge-mfa",
  unavailable: "bridge-down",
});

// Any identifier works with a test password. Returns null on success, otherwise a reason.
export async function verifyCredentials({ password }) {
  if (password === TEST_PASSWORDS.valid) return null;
  if (password === TEST_PASSWORDS.verificationRequired) return "VERIFICATION_REQUIRED";
  if (password === TEST_PASSWORDS.unavailable) return "BRIDGE_UNAVAILABLE";
  return "INVALID_CREDENTIALS";
}

const LOGIN_PROBLEMS = { EXPIRED: "LOGIN_EXPIRED", VERIFICATION_REQUIRED: "VERIFICATION_REQUIRED" };

// Returns null when the saved sign-in still works, otherwise a reason.
export async function checkSession({ userId, credentials }) {
  const settings = await simulationRepository.find(userId);
  return LOGIN_PROBLEMS[settings.loginState] ?? (await verifyCredentials(credentials));
}

// Possible answers: ADMITTED, WAITING, RETRY (temporary network problem) or FAILED with a reason.
export async function join({ userId, credentials }) {
  const settings = await simulationRepository.find(userId);
  const loginProblem = LOGIN_PROBLEMS[settings.loginState] ?? (await verifyCredentials(credentials));
  if (loginProblem) return { state: "FAILED", reason: loginProblem };
  if (settings.linkState === "EXPIRED") return { state: "FAILED", reason: "INVALID_LINK" };
  // Room and muted media must be confirmed before asking to enter.
  if (!settings.mediaConfirmed) return { state: "FAILED", reason: "MEDIA_UNCONFIRMED" };
  if (settings.admission === "NETWORK_ERROR") return { state: "RETRY" };
  if (settings.admission === "DENY") return { state: "FAILED", reason: "ADMISSION_DENIED" };
  return { state: settings.admission === "MANUAL" ? "WAITING" : "ADMITTED" };
}

// Tries to return to a room after a drop. `simulatedRecovery` says which attempt works.
export async function reconnect({ call }) {
  const works = call.simulatedRecovery !== null && call.retryCount >= call.simulatedRecovery;
  return { state: works ? "ADMITTED" : "RETRY" };
}

// Nothing to close: a simulated session exists only in the database.
export async function leave() {}

export async function hasCaptions(userId, db) {
  const settings = await simulationRepository.find(userId, db);
  return settings.captionsAvailable;
}

// A cloud browser has no camera or microphone of the user's computer.
export const capabilities = Object.freeze({
  microphone: { available: false, reason: "A cloud assistant cannot use your computer's microphone." },
  camera: { available: false, reason: "A cloud assistant cannot use your computer's camera." },
  summary: { available: true, reason: null },
  nameMentions: { available: false, reason: "No approved live caption source is connected." },
  mobileAlerts: { available: false, reason: "No approved mobile notification channel is connected." },
});
