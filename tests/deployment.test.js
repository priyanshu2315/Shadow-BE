import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const check = (settings = {}, args = []) => spawnSync(process.execPath,
  ["scripts/check-deployment.js", ...args], {
    encoding: "utf8",
    env: { ...process.env, ...settings },
    timeout: 30_000,
  });

test("deployment preflight launches the installed browser without infrastructure", () => {
  const result = check({}, ["--browser"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Chromium launch passed/);
});

test("live preflight requires controls even while execution is disabled", () => {
  const result = check({
    BRIDGE_MODE: "live", EXECUTION_ENABLED: "false", BRIDGE_UI_FILE: "",
    BRIDGE_ORIGIN: "https://bridge.example.com",
    BRIDGE_MEETING_LINKS: "https://bridge.example.com/room?roomId={code}",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Set BRIDGE_UI_FILE/);
});

test("live preflight validates controls without connecting to Bridge", () => {
  const settings = {
    BRIDGE_MODE: "live", BRIDGE_UI_FILE: "tests/bridge-ui.json",
    BRIDGE_ORIGIN: "https://bridge.example.com",
    BRIDGE_MEETING_LINKS: "https://bridge.example.com/room?roomId={code}",
  };
  const valid = check(settings);
  assert.equal(valid.status, 0, valid.stderr);
  const missing = check({ ...settings, BRIDGE_UI_FILE: "tests/missing-controls.json" });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Invalid BRIDGE_UI_FILE/);
});

test("production preflight rejects insecure frontend and CORS origins", () => {
  const settings = { NODE_ENV: "production", EMAIL_DRIVER: "smtp", SMTP_HOST: "smtp.example.test" };
  assert.match(check(settings).stderr, /FRONTEND_URL/);
  assert.match(check({ ...settings, FRONTEND_URL: "https://shadow.example.com" }).stderr, /CORS_ORIGINS/);
  const valid = check({
    ...settings, FRONTEND_URL: "https://shadow.example.com", CORS_ORIGINS: "https://shadow.example.com",
  });
  assert.equal(valid.status, 0, valid.stderr);
});
