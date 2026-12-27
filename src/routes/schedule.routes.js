import { Router } from "express";
import * as scheduleController from "../controllers/schedule.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { idParams } from "../validators/common.validator.js";
import { createBody, listQuery, previewBody, updateBody } from "../validators/schedule.validator.js";

export const scheduleRoutes = Router();

const withId = validate({ params: idParams });

scheduleRoutes.use(requireAuth);
scheduleRoutes.get("/", validate({ query: listQuery }), scheduleController.list);
scheduleRoutes.post("/", validate({ body: createBody }), scheduleController.create);
scheduleRoutes.post("/preview", validate({ body: previewBody }), scheduleController.preview);
scheduleRoutes.get("/:id", withId, scheduleController.get);
scheduleRoutes.patch("/:id", withId, validate({ body: updateBody }), scheduleController.update);
scheduleRoutes.delete("/:id", withId, scheduleController.cancel);
scheduleRoutes.get("/:id/duplicate", withId, scheduleController.getDuplicate);
scheduleRoutes.post("/:id/changes/preview", withId, validate({ body: updateBody }), scheduleController.previewChange);
scheduleRoutes.post("/:id/pause", withId, scheduleController.pause);
scheduleRoutes.post("/:id/resume", withId, scheduleController.resume);
scheduleRoutes.delete("/:id/history", withId, scheduleController.removeHistory);
