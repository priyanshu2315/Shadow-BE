import { Router } from "express";
import * as notificationController from "../controllers/notification.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { idParams } from "../validators/common.validator.js";
import { listQuery } from "../validators/notification.validator.js";

export const notificationRoutes = Router();

notificationRoutes.use(requireAuth);
notificationRoutes.get("/", validate({ query: listQuery }), notificationController.list);
notificationRoutes.post("/read-all", notificationController.markAllRead);
notificationRoutes.post("/:id/read", validate({ params: idParams }), notificationController.markRead);
