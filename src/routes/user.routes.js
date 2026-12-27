import { Router } from "express";
import * as userController from "../controllers/user.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { limitAuthAttempts } from "../middlewares/rate-limit.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { passwordBody, updateBody } from "../validators/user.validator.js";

export const userRoutes = Router();

userRoutes.use(requireAuth);
userRoutes.get("/me", userController.getMe);
userRoutes.patch("/me", validate({ body: updateBody }), userController.updateMe);
userRoutes.post("/me/password", limitAuthAttempts, validate({ body: passwordBody }), userController.changePassword);
