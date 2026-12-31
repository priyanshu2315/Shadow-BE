import { createHash, randomBytes } from "node:crypto";

export const createToken = () => randomBytes(32).toString("base64url");
// Letters and digits only: some mail apps cut a "-" or "_" off the end of a link.
export const createLinkToken = () => randomBytes(32).toString("hex");
export const hashToken = (token) => createHash("sha256").update(token).digest("hex");
