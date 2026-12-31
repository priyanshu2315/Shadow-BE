import { Router } from "express";
import * as callController from "../controllers/call.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { listQuery, updateBody } from "../validators/call.validator.js";
import { idParams } from "../validators/common.validator.js";

export const callRoutes = Router();

const withId = validate({ params: idParams });

callRoutes.use(requireAuth);
callRoutes.get("/", validate({ query: listQuery }), callController.list);
callRoutes.get("/:id", withId, callController.get);
callRoutes.patch("/:id", withId, validate({ body: updateBody }), callController.update);
callRoutes.delete("/:id", withId, callController.remove);
callRoutes.get("/:id/link", withId, callController.getLink);
callRoutes.get("/:id/transcript", withId, callController.getTranscript);
callRoutes.post("/:id/skip", withId, callController.skip);
callRoutes.post("/:id/leave", withId, callController.leave);
