import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { env } from "./env.js";

// "minimal" keeps query arguments (hashes, encrypted links) out of error messages.
export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  errorFormat: "minimal",
  transactionOptions: { maxWait: 10_000, timeout: 30_000 },
});

// Prisma's PostgreSQL driver treats every stored time as UTC. With another session timezone
// calls would start hours early or late, so the app refuses to run.
export async function checkDatabase() {
  const [{ TimeZone: timezone }] = await prisma.$queryRaw`SHOW TIMEZONE`;
  if (!["UTC", "Etc/UTC", "GMT", "Etc/GMT"].includes(timezone)) {
    throw new Error(
      `The database timezone is "${timezone}" but must be UTC. Run: ALTER DATABASE <name> SET timezone TO 'UTC'; then restart.`,
    );
  }
}
