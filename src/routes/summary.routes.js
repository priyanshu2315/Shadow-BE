import { Router } from "express";
import * as summaryController from "../controllers/summary.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { callParams, listQuery } from "../validators/summary.validator.js";

export const summaryRoutes = Router();

const withCallId = validate({ params: callParams });

summaryRoutes.use(requireAuth);
summaryRoutes.get("/", validate({ query: listQuery }), summaryController.list);
summaryRoutes.get("/:callId", withCallId, summaryController.get);
summaryRoutes.post("/:callId", withCallId, summaryController.create);
summaryRoutes.post("/:callId/retry", withCallId, summaryController.retry);
summaryRoutes.delete("/:callId", withCallId, summaryController.remove);
