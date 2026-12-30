import { Router } from "express";
import * as bridgeController from "../controllers/bridge.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { limitCredentialChecks } from "../middlewares/rate-limit.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { credentialsBody } from "../validators/bridge.validator.js";

export const bridgeRoutes = Router();

bridgeRoutes.use(requireAuth);
bridgeRoutes.get("/config", bridgeController.getConfig);
bridgeRoutes.get("/connection", bridgeController.getConnection);
bridgeRoutes.post(
  "/connection/test",
  limitCredentialChecks,
  validate({ body: credentialsBody }),
  bridgeController.testConnection,
);
bridgeRoutes.post("/connection/check", limitCredentialChecks, bridgeController.checkSavedConnection);
bridgeRoutes.put(
  "/connection",
  limitCredentialChecks,
  validate({ body: credentialsBody }),
  bridgeController.saveConnection,
);
bridgeRoutes.get("/connection/impact", bridgeController.getImpact);
bridgeRoutes.delete("/connection", bridgeController.disconnect);
