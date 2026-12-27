import { queueConnected } from "../config/queue.js";
import { getStatus } from "../services/worker-health.service.js";
import { within } from "../utils/within.js";

export function check(_req, res) {
  res.json({ data: { status: "ok" } });
}

// Availability of the scheduling service. No account data or infrastructure details.
export async function ready(_req, res) {
  res.set("Cache-Control", "no-store");
  const worker = await within(3000, getStatus()).catch(() => null);
  if (!queueConnected() || worker?.status !== "OK") {
    return res.status(503).json({ code: "SERVICE_DEGRADED", error: "Scheduling service is not ready." });
  }
  return check(_req, res);
}
