import { prisma } from "../src/config/database.js";
import { getStatus } from "../src/services/worker-health.service.js";

try {
  if ((await getStatus()).status !== "OK") process.exitCode = 1;
} catch {
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
