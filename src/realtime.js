import { createAdapter } from "@socket.io/redis-adapter";
import { Server } from "socket.io";
import { env } from "./config/env.js";
import { createBlockingConnection, producerConnection } from "./config/redis.js";
import { requireSocketAuth } from "./middlewares/auth.middleware.js";
import { sessionRoom, userRoom } from "./services/realtime.service.js";

// Adds live updates to the HTTP server. The server chooses the rooms, so a browser
// can never subscribe to the data of another user.
export function startRealtime(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: env.CORS_ORIGINS },
    // Subscribing needs a connection of its own.
    adapter: createAdapter(producerConnection, createBlockingConnection("socket-subscribe")),
  });
  io.use(requireSocketAuth);
  io.on("connection", (socket) => {
    socket.join([userRoom(socket.data.userId), sessionRoom(socket.data.sessionId)]);
  });
  return io;
}
