import { Router } from "express";
import * as authController from "../controllers/auth.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { limitAuthAttempts, limitEmailRequests } from "../middlewares/rate-limit.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { emailBody, loginBody, registerBody, resetPasswordBody, tokenBody } from "../validators/auth.validator.js";

export const authRoutes = Router();

authRoutes.post("/logout", requireAuth, authController.logout);

authRoutes.use(limitAuthAttempts);
authRoutes.post("/register", validate({ body: registerBody }), authController.register);
authRoutes.post("/login", validate({ body: loginBody }), authController.login);
authRoutes.post("/email-link", validate({ body: tokenBody }), authController.loginByEmailLink);
authRoutes.post("/verify-email", validate({ body: tokenBody }), authController.verifyEmail);
authRoutes.post("/resend-verification", limitEmailRequests, validate({ body: emailBody }), authController.resendVerification);
authRoutes.post("/forgot-password", limitEmailRequests, validate({ body: emailBody }), authController.forgotPassword);
authRoutes.post("/reset-password", validate({ body: resetPasswordBody }), authController.resetPassword);
