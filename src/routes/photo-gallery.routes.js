import express, { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { idParams } from "../validators/common.validator.js";
import { galleryBody } from "../validators/photo-gallery.validator.js";
import * as galleries from "../services/photo-gallery.service.js";

export const photoGalleryRoutes = Router();
photoGalleryRoutes.use(requireAuth, (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
photoGalleryRoutes.get("/", async (req, res) => res.json({ data: await galleries.list(req.user.id) }));
photoGalleryRoutes.post("/", rateLimit({ windowMs: 60_000, limit: 10, keyGenerator: (req) => req.user.id,
  message: { error: "Too many uploads. Wait a minute and try again.", code: "TOO_MANY_ATTEMPTS" },
}),
  express.json({ limit: "2mb" }), validate({ body: galleryBody }), async (req, res) => {
    res.status(201).json({ data: await galleries.create(req.user.id, req.validated.body) });
  });
photoGalleryRoutes.get("/:id", validate({ params: idParams }), async (req, res) => {
  res.json({ data: await galleries.read(req.user.id, req.validated.params.id) });
});
photoGalleryRoutes.delete("/:id", validate({ params: idParams }), async (req, res) => {
  await galleries.remove(req.user.id, req.validated.params.id);
  res.status(204).end();
});
