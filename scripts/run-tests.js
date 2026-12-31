// Runs the tests against a temporary PostgreSQL, so your real database is never touched.
// Usage: npm test            (all tests)
//        npm test -- <file>  (one file)
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const port = await freePort();
const directory = mkdtempSync(join(tmpdir(), "shadow-test-"));
const postgres = new EmbeddedPostgres({
  databaseDir: join(directory, "data"),
  user: "postgres",
  password: "postgres",
  port,
  persistent: false,
  // UTF8 regardless of the language of this computer.
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  // Hosted databases run in UTC; this computer may not.
  postgresFlags: ["-c", "timezone=UTC"],
  onLog: () => {},
});

const url = `postgresql://postgres:postgres@127.0.0.1:${port}/shadow_test`;
// Every value is set here, so nothing comes from .env.
const env = {
  ...process.env,
  NODE_ENV: "test",
  PORT: "0",
  TRUST_PROXY_HOPS: "0",
  DATABASE_URL: url,
  DIRECT_DATABASE_URL: url,
  // Nothing listens here. The tests also prove that saving works while the queue is down.
  REDIS_URL: "redis://127.0.0.1:1",
  JWT_SECRET: randomBytes(32).toString("hex"),
  ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  FRONTEND_URL: "http://localhost:5173",
  CORS_ORIGINS: "http://localhost:5173",
  REQUIRE_EMAIL_VERIFICATION: "false",
  SESSION_TTL_HOURS: "168",
  EMAIL_DRIVER: "log",
  SECRET_STORE: "database",
  GROQ_API_KEY: "",
  BRIDGE_MODE: "simulation",
  BRIDGE_REQUIRE_AGENT_CLAIM: "true",
  BRIDGE_REQUIRE_AGENT_NAME: "true",
  BRIDGE_UI_FILE: "",
  BRIDGE_TEST_AGENT_TOKEN: "",
  BRIDGE_TEST_LINK: "",
  BRIDGE_ORIGIN: "https://bridge.example.test",
  BRIDGE_MEETING_LINKS: "https://meet.example.test/m/{code},https://rooms.example.test/room?roomId={code}",
  EXECUTION_ENABLED: "true",
};

const run = (args) => spawnSync(process.execPath, args, { stdio: "inherit", env }).status ?? 1;

async function stopPostgres() {
  if (process.platform !== "win32" || !postgres.process) return postgres.stop();
  // embedded-postgres uses taskkill on Windows and waits forever if that command
  // is denied. pg_ctl stops only this temporary cluster and waits for its children.
  const { pg_ctl: pgCtl } = await import("@embedded-postgres/windows-x64");
  const stopped = spawnSync(pgCtl, ["-D", join(directory, "data"), "stop", "-m", "fast", "-w", "-t", "10"], {
    stdio: "inherit", windowsHide: true, timeout: 15_000,
  });
  if (stopped.status !== 0) throw new Error("Could not stop the temporary test database.");
  // The pinned helper keeps this handle for its exit hook. The cluster is already
  // stopped, so prevent a second stop waiting for an exit event that has fired.
  postgres.process = undefined;
}

let status;
try {
  await postgres.initialise();
  await postgres.start();
  await postgres.createDatabase("shadow_test");
  status = run(["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  if (status === 0) {
    const files = process.argv.slice(2);
    status = run(["--test", "--test-concurrency=1", ...(files.length ? files : ["tests/**/*.test.js"])]);
  }
} finally {
  await stopPostgres();
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exitCode = status ?? 1;
