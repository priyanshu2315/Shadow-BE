import { logger } from "../config/logger.js";
import { AppError } from "../utils/app-error.js";

export function notFound(_req, _res) {
  throw new AppError(404, "This address does not exist.", "ROUTE_NOT_FOUND");
}

// Express recognises an error handler by its four parameters.
export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof AppError) {
    return res.status(error.status).json({ error: error.message, ...(error.code && { code: error.code }) });
  }
  // Raised by express.json() for a broken or oversized body.
  if (error.type === "entity.parse.failed") {
    return res.status(400).json({ error: "The request body is not valid JSON.", code: "INVALID_JSON" });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ error: "The request body is too large.", code: "BODY_TOO_LARGE" });
  }
  logger.error("Unexpected error", error, { method: req.method, route: req.route?.path });
  return res.status(500).json({ error: "Something went wrong. Please try again.", code: "INTERNAL_ERROR" });
}
