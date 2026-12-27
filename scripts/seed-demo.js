// Creates one demo account filled with fictitious data.
// Usage: npm run db:seed -- <email> <password>
import { env } from "../src/config/env.js";
import { prisma } from "../src/config/database.js";
import { closeRedis } from "../src/config/redis.js";
import * as userRepository from "../src/repositories/user.repository.js";
import * as simulationRepository from "../src/repositories/simulation.repository.js";
import * as simulationJobService from "../src/services/simulation-job.service.js";
import { hashPassword } from "../src/utils/password.js";
import { registerBody } from "../src/validators/auth.validator.js";

const input = registerBody.safeParse({ name: "Demo User", email: process.argv[2], password: process.argv[3] });
if (!input.success || env.BRIDGE_MODE !== "simulation") {
  console.error("Usage: npm run db:seed -- <email> <password>   (password: at least 8 characters, simulation mode only)");
  process.exit(1);
}
const { name, email, password, timezone } = input.data;

const created = await userRepository.create({
  name,
  email,
  timezone,
  passwordHash: await hashPassword(password),
  emailVerifiedAt: new Date(),
});
// An existing account is never overwritten by a mistyped email.
if (!created) {
  console.error("This email already has an account. Use another email, or reset the demo data inside the app.");
  process.exit(1);
}

await simulationRepository.claimJob(created.id, { jobKind: "RESET_WITH_DEMO", jobStartedAt: new Date() });
await simulationJobService.run(created.id);
const { jobStatus } = await simulationRepository.find(created.id);
console.log(jobStatus === "IDLE" ? `Demo account ready: ${email}` : "The demo data could not be created. See the error above.");

await prisma.$disconnect();
closeRedis();
process.exit(jobStatus === "IDLE" ? 0 : 1);
