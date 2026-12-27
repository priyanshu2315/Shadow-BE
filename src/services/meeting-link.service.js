import { env } from "../config/env.js";
import { AppError } from "../utils/app-error.js";
import { decrypt, encrypt } from "../utils/encryption.js";
import { findMeetingCode } from "../utils/link-pattern.js";
import { maskLink } from "../utils/mask.js";

// The meeting code of an approved link, or undefined.
export const findCode = (url) => env.BRIDGE_MEETING_LINKS.map((pattern) => findMeetingCode(url, pattern)).find(Boolean);

const invalid = (message) => new AppError(422, message, "INVALID_MEETING_LINK");

// Accepts only links with the shape of BRIDGE_MEETING_LINKS. The exact origin comparison
// rejects lookalike hosts, other ports, http and private network addresses.
export function protect(input) {
  if (!URL.canParse(input)) throw invalid("Enter a complete meeting link that starts with https://.");
  const url = new URL(input);
  if (url.protocol !== "https:") throw invalid("The meeting link must start with https://.");
  if (url.username || url.password) throw invalid("The meeting link must not contain a username or password.");
  if (!env.BRIDGE_MEETING_LINKS.some((pattern) => pattern.origin === url.origin)) {
    throw invalid("This is not an approved Bridge meeting address. Paste the link from your Bridge invitation.");
  }
  const code = findCode(url);
  if (!code) throw invalid("This Bridge link does not point to a meeting.");
  return { linkCiphertext: encrypt(url.href, env.ENCRYPTION_KEY), maskedLink: maskLink(url.host, code) };
}

export const reveal = (linkCiphertext) => decrypt(linkCiphertext, env.ENCRYPTION_KEY);
