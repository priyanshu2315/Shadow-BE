import { env } from "../config/env.js";
import * as simulation from "./bridge-simulation.service.js";

// Everything else talks to Bridge through this object. An approved live integration
// must offer the same functions: verifyCredentials, checkSession, join, reconnect,
// leave, hasCaptions and capabilities.
const providers = { simulation };

export const bridge = providers[env.BRIDGE_MODE];
