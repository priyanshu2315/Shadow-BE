import { logger } from "../config/logger.js";

// Logs the route pattern, not the URL, so identifiers and search text stay out of the logs.
export function requestLog(req, res, next) {
  const startedAt = performance.now();
  res.on("finish", () => {
    logger.info("Request", {
      method: req.method,
      route: `${req.baseUrl}${req.route?.path ?? ""}` || "unmatched",
      status: res.statusCode,
      ms: Math.round(performance.now() - startedAt),
    });
  });
  next();
}
