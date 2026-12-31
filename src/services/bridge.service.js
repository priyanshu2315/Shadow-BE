import { env } from "../config/env.js";
import * as live from "./bridge-live.service.js";
import * as simulation from "./bridge-simulation.service.js";

// Everything else talks to Bridge through this object. Both providers offer the same:
// verifyCredentials, checkSession, join, reconnect, leave, shutdown, hasCaptions, waitForText,
// capabilities and holdsSessions (whether a worker keeps a real connection open).
// verifyCredentials returns { identifier } from the provider or { problem }.
// A live provider must confirm the identity before returning an identifier.
const providers = { simulation, live };

export const bridge = providers[env.BRIDGE_MODE];
