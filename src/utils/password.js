import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const LENGTH = 32;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password.normalize("NFKC"), salt, LENGTH, COST);
  return `${salt.toString("base64")}.${hash.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const [salt, expected] = stored.split(".").map((part) => Buffer.from(part, "base64"));
  const actual = await scryptAsync(password.normalize("NFKC"), salt, LENGTH, COST);
  return timingSafeEqual(actual, expected);
}
