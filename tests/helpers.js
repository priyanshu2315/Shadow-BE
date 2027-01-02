import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { app } from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { closeRedis } from "../src/config/redis.js";
import * as clockService from "../src/services/clock.service.js";
import { moveClock } from "../src/services/simulation-job.service.js";

export { prisma };

const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address();
export const baseUrl = `http://127.0.0.1:${port}`;

export async function stop() {
  server.closeAllConnections();
  server.close();
  closeRedis();
  await prisma.$disconnect();
}

// Sends a request and checks the status. Returns `data`, or the whole error body.
export async function request(method, path, { token, body, status = 200 } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  assert.equal(response.status, status, `${method} ${path} -> ${response.status} ${text}`);
  return response.ok ? json?.data : json;
}

export const link = (code = "daily-standup") => `https://meet.example.test/m/${code}`;

// India Standard Time, as in the examples of PRODUCT.md.
export const ist = (text) => new Date(`${text.replace(" ", "T")}:00+05:30`);

// A signed-in user with their own clock and, by default, a connected Bridge account.
export async function createUser({ now = "2027-01-01 08:00", connected = true } = {}) {
  const email = `user-${randomUUID()}@example.test`;
  const password = "correct horse battery";
  const { token, user } = await request("POST", "/auth/register", {
    body: { name: "Test User", email, password },
    status: 201,
  });
  await clockService.set(user.id, ist(now));

  const api = (method, path, body, status) => request(method, path, { token, body, status });
  if (connected) await api("PUT", "/bridge/connection", { identifier: "EMP1001", password: "bridge-demo" });
  return {
    ...user,
    password,
    token,
    api,
    create: (input, status = 201) => api("POST", "/schedules", scheduleInput(input), status),
    calls: async (scheduleId, query = "") =>
      (await api("GET", `/calls?scheduleId=${scheduleId}&sortOrder=asc&limit=100${query}`)).array,
    advanceTo: (time) => moveClock(user.id, ist(time)),
    simulate: (settings) => api("PATCH", "/simulation", settings),
    event: (callId, event, more = {}, status = 200) =>
      api("POST", `/simulation/calls/${callId}/events`, { event, ...more }, status),
    notifications: async () => (await api("GET", "/notifications?limit=100")).array,
  };
}

export const scheduleInput = (input = {}) => ({
  requestId: randomUUID(),
  meetingName: "Daily standup",
  meetingUrl: link(),
  type: "ONE_TIME",
  startDate: "2027-01-04",
  startTime: "10:00",
  endTime: "10:30",
  timezone: "Asia/Kolkata",
  ...input,
});

export const standup = (input) => ({ type: "RECURRING", weekdays: [1, 2, 3, 4, 5], ...input });
export const townHall = (input) => ({
  type: "RECURRING",
  meetingName: "Saturday town hall",
  weekdays: [6],
  startDate: "2027-01-09",
  startTime: "09:45",
  endTime: "10:35",
  linkMode: "NEW_LINK_EACH_CALL",
  ...input,
});
