import { Router } from "express";
import * as simulationController from "../controllers/simulation.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireSimulation } from "../middlewares/simulation.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { idParams } from "../validators/common.validator.js";
import { advanceBody, callEventBody, resetBody, settingsBody } from "../validators/simulation.validator.js";

export const simulationRoutes = Router();

simulationRoutes.use(requireAuth, requireSimulation);
simulationRoutes.get("/", simulationController.get);
simulationRoutes.patch("/", validate({ body: settingsBody }), simulationController.updateSettings);
simulationRoutes.post("/clock/advance", validate({ body: advanceBody }), simulationController.advanceClock);
simulationRoutes.post("/reset", validate({ body: resetBody }), simulationController.reset);
simulationRoutes.post(
  "/calls/:id/events",
  validate({ params: idParams, body: callEventBody }),
  simulationController.sendCallEvent,
);
