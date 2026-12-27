import { app } from "./src/app.js";
import { checkDatabase } from "./src/config/database.js";
import { env } from "./src/config/env.js";
import { logger } from "./src/config/logger.js";
import { startRealtime } from "./src/realtime.js";
import { checkDatabaseMode } from "./src/services/deployment.service.js";

await checkDatabase();
await checkDatabaseMode();

const server = app.listen(env.PORT, (error) => {
  if (error) throw error;
  logger.info("API is listening", {
    port: server.address().port,
    bridgeMode: env.BRIDGE_MODE,
  });
});
const io = startRealtime(server);

// Closes open connections and exits. A second signal exits at once.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    setTimeout(() => process.exit(1), 10_000).unref();
    io.close(() => process.exit(0));
  });
}
