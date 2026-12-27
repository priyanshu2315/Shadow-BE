import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

// No copying credentials from development. Refuse to replace existing keys.
const template = readFileSync(new URL("../deploy/server.env.example", import.meta.url), "utf8");
const contents = template
  .replaceAll("GENERATE_HEX", () => randomBytes(48).toString("hex"))
  .replace("GENERATE_BASE64", randomBytes(32).toString("base64"));
try {
  writeFileSync(".env.server", contents, { flag: "wx", mode: 0o600 });
  console.log("Created .env.server. Set the frontend origin and SMTP settings, then back up the file privately.");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.error("Kept the existing .env.server. Edit that file to update the deployment.");
  process.exitCode = 1;
}
