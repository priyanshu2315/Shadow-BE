// Read configuration and optionally launch Chromium; never join a meeting or write to a database.
import { env } from "../src/config/env.js";

const options = process.argv.slice(2);
if (options.some((option) => option !== "--browser")) {
  console.error("Usage: npm run deploy:check -- [--browser]");
  process.exitCode = 1;
} else {
  let browser;
  try {
    if (env.BRIDGE_MODE === "live") {
      if (!env.BRIDGE_UI_FILE) throw new Error("Set BRIDGE_UI_FILE before deploying live calls.");
      // Import validates the controls file without opening a connection to Bridge.
      await import("../src/services/bridge-page.service.js");
    }
    if (env.NODE_ENV === "production") {
      const frontend = new URL(env.FRONTEND_URL);
      if (frontend.protocol !== "https:" || frontend.origin !== env.FRONTEND_URL ||
          frontend.username || frontend.password) {
        throw new Error("FRONTEND_URL must be an HTTPS origin in production.");
      }
      if (env.CORS_ORIGINS.some((origin) => {
        try { return new URL(origin).protocol !== "https:" || new URL(origin).origin !== origin; }
        catch { return true; }
      })) throw new Error("CORS_ORIGINS must contain HTTPS origins in production.");
    }
    if (options.includes("--browser")) {
      const { chromium } = await import("playwright");
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage();
      await page.setContent("<title>Shadow preflight</title>");
      if (await page.title() !== "Shadow preflight") throw new Error("Browser smoke check failed.");
    }
    console.log(`Configuration valid. Mode: ${env.BRIDGE_MODE}. Execution: ${env.EXECUTION_ENABLED ? "enabled" : "disabled"}.`);
    if (options.includes("--browser")) console.log("Chromium launch passed.");
    console.log("Database, Redis, SMTP, and real meeting execution still require runtime checks.");
  } catch (error) {
    // Library errors can contain local paths or settings. Print only our own actionable errors.
    const known = /^(Set BRIDGE_UI_FILE|Invalid BRIDGE_UI_FILE|FRONTEND_URL|CORS_ORIGINS|Browser smoke check)/;
    console.error(known.test(error.message) ? error.message : "Preflight failed. Check the controls file and installed Chromium dependencies.");
    process.exitCode = 1;
  } finally {
    await browser?.close();
  }
}
