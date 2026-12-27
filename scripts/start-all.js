// Runs the API and the worker in one terminal and starts a program again when it stops.
// Unlike nodemon it ignores file changes, so an edit cannot interrupt a running call.
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

let isStopping = false;
const running = new Set();

async function keepRunning(file) {
  while (!isStopping) {
    const child = spawn(process.execPath, [file], { stdio: "inherit" });
    running.add(child);
    const code = await new Promise((resolve) => child.once("exit", resolve));
    running.delete(child);
    if (isStopping) return;
    console.error(`${file} stopped (exit code ${code}). Starting it again in 5 seconds.`);
    await delay(5000);
  }
}

// Ctrl+C reaches both programs directly. They leave open rooms first, so wait for them.
process.on("SIGINT", () => { isStopping = true; });
process.on("SIGTERM", () => {
  isStopping = true;
  for (const child of running) child.kill("SIGTERM");
});

await Promise.all(["server.js", "worker.js"].map(keepRunning));
