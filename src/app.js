import cors from "cors";
import express from "express";
import helmet from "helmet";
import { fileURLToPath } from "node:url";
import { env } from "./config/env.js";
import { errorHandler, notFound } from "./middlewares/error.middleware.js";
import { requestLog } from "./middlewares/request-log.middleware.js";
import { authRoutes } from "./routes/auth.routes.js";
import { bridgeRoutes } from "./routes/bridge.routes.js";
import { callRoutes } from "./routes/call.routes.js";
import { dashboardRoutes } from "./routes/dashboard.routes.js";
import { healthRoutes } from "./routes/health.routes.js";
import { notificationRoutes } from "./routes/notification.routes.js";
import { scheduleRoutes } from "./routes/schedule.routes.js";
import { simulationRoutes } from "./routes/simulation.routes.js";
import { summaryRoutes } from "./routes/summary.routes.js";
import { userRoutes } from "./routes/user.routes.js";
import { photoGalleryRoutes } from "./routes/photo-gallery.routes.js";

export const app = express();

app.set("trust proxy", env.TRUST_PROXY_HOPS);
app.use(requestLog);
app.use(helmet());
app.use(cors({ origin: env.CORS_ORIGINS }));
// Authenticate before reading larger photo bodies; other API limits stay small.
app.use("/api/photo-galleries", photoGalleryRoutes);
app.use(express.json({ limit: "100kb" }));
app.use("/photo-studio", express.static(fileURLToPath(new URL("../public/photo-studio", import.meta.url))));

app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/bridge", bridgeRoutes);
app.use("/api/schedules", scheduleRoutes);
app.use("/api/calls", callRoutes);
app.use("/api/summaries", summaryRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/simulation", simulationRoutes);

app.use(notFound);
app.use(errorHandler);
