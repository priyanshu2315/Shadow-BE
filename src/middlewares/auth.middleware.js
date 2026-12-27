import * as authService from "../services/auth.service.js";

export async function requireAuth(req, _res, next) {
  const [scheme, token] = (req.get("authorization") ?? "").split(" ");
  const { user, sessionId } = await authService.authenticate(scheme === "Bearer" ? token : undefined);
  req.user = user;
  req.sessionId = sessionId;
  next();
}

// Same check for a Socket.IO connection. The browser sends { auth: { token } }.
export async function requireSocketAuth(socket, next) {
  try {
    const { user, sessionId } = await authService.authenticate(socket.handshake.auth?.token);
    socket.data = { userId: user.id, sessionId };
    next();
  } catch {
    next(new Error("UNAUTHENTICATED"));
  }
}
