import { z } from "zod";

export const galleryBody = z.strictObject({
  name: z.string().trim().min(1).max(60),
  frameDurationMs: z.int().min(120).max(1500).default(180),
  photos: z.array(z.string().max(250_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/)).min(5).max(7),
});
