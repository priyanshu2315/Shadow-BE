import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { mailer } from "../src/config/mailer.js";
import { sendEmail } from "../src/services/auth-email.service.js";
import { createUser, prisma, request, stop } from "./helpers.js";

after(stop);

// Sends the email as the worker would and returns the token from its link.
async function readEmailedToken(userId, type) {
  const send = mock.method(mailer, "sendMail", async () => {});
  await sendEmail(userId, type);
  const [message] = send.mock.calls[0].arguments;
  send.mock.restore();
  return new URL(message.text.match(/http\S+/)[0]).searchParams.get("token");
}

test("sign up, sign in, sign out", async () => {
  const user = await createUser({ connected: false });
  const body = { email: user.email.toUpperCase(), password: user.password };
  const session = await request("POST", "/auth/login", { body });
  assert.equal(session.user.email, user.email);
  assert.ok(!JSON.stringify(session).toLowerCase().includes("hash"));

  await request("POST", "/auth/logout", { token: session.token, status: 204 });
  assert.equal((await request("GET", "/users/me", { token: session.token, status: 401 })).code, "UNAUTHENTICATED");
  // The other session of the same user still works.
  assert.equal((await user.api("GET", "/users/me")).email, user.email);
});

test("wrong sign-ins give the same answer, and an email can be used once", async () => {
  const user = await createUser({ connected: false });
  const wrong = await request("POST", "/auth/login", { body: { email: user.email, password: "wrong" }, status: 401 });
  const unknown = await request("POST", "/auth/login", { body: { email: "nobody@example.test", password: "wrong" }, status: 401 });
  assert.deepEqual(wrong, unknown);
  const again = { name: "Copy", email: user.email, password: "another password" };
  assert.equal((await request("POST", "/auth/register", { body: again, status: 409 })).code, "EMAIL_TAKEN");
});

test("a disabled account is blocked at once", async () => {
  const user = await createUser({ connected: false });
  await prisma.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
  await user.api("GET", "/users/me", undefined, 401);
  const body = { email: user.email, password: user.password };
  assert.equal((await request("POST", "/auth/login", { body, status: 403 })).code, "ACCOUNT_DISABLED");
});

test("a reset link works once and signs out every session", async () => {
  const user = await createUser({ connected: false });
  const token = await readEmailedToken(user.id, "RESET_PASSWORD");
  const body = { token, password: "a brand new password" };
  await request("POST", "/auth/reset-password", { body, status: 204 });
  assert.equal((await request("POST", "/auth/reset-password", { body, status: 400 })).code, "INVALID_TOKEN");
  await user.api("GET", "/users/me", undefined, 401);
  await request("POST", "/auth/login", { body: { email: user.email, password: user.password }, status: 401 });
  const session = await request("POST", "/auth/login", { body: { email: user.email, password: body.password } });
  assert.equal(session.user.isEmailVerified, true);
});

test("an email is confirmed with its own kind of link only", async () => {
  const user = await createUser({ connected: false });
  const reset = await readEmailedToken(user.id, "RESET_PASSWORD");
  await request("POST", "/auth/verify-email", { body: { token: reset }, status: 400 });
  const verify = await readEmailedToken(user.id, "VERIFY_EMAIL");
  await request("POST", "/auth/verify-email", { body: { token: verify }, status: 204 });
  assert.equal((await user.api("GET", "/users/me")).isEmailVerified, true);
});

test("changing the password keeps this session and ends the others", async () => {
  const user = await createUser({ connected: false });
  const other = await request("POST", "/auth/login", { body: { email: user.email, password: user.password } });
  const wrong = { currentPassword: "wrong", newPassword: "a brand new password" };
  assert.equal((await user.api("POST", "/users/me/password", wrong, 422)).code, "WRONG_PASSWORD");
  await user.api("POST", "/users/me/password", { ...wrong, currentPassword: user.password }, 204);
  await user.api("GET", "/users/me");
  await request("GET", "/users/me", { token: other.token, status: 401 });
});

test("forgot password says so when email is not available, for every address", async () => {
  // The queue is down in the tests.
  const user = await createUser({ connected: false });
  for (const email of [user.email, "nobody@example.test"]) {
    const answer = await request("POST", "/auth/forgot-password", { body: { email }, status: 503 });
    assert.equal(answer.code, "SERVICE_DEGRADED");
  }
});

test("errors always have the same shape", async () => {
  assert.deepEqual(await request("GET", "/nothing", { status: 404 }), {
    error: "This address does not exist.",
    code: "ROUTE_NOT_FOUND",
  });
  const invalid = await request("POST", "/auth/login", { body: { email: "x", password: "y" }, status: 400 });
  assert.deepEqual(invalid, { error: "email: must be a valid email address", code: "VALIDATION_ERROR" });
  const user = await createUser({ connected: false });
  await user.api("GET", "/calls/not-an-id", undefined, 400);
});

test("health", async () => assert.deepEqual(await request("GET", "/health"), { status: "ok" }));

test("readiness returns 503 while the queue is offline", async () => {
  const result = await request("GET", "/health/ready", { status: 503 });
  assert.equal(result.code, "SERVICE_DEGRADED");
});
