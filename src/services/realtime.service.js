import { realtimeEmitter } from "../config/realtime.js";

export const userRoom = (userId) => `user:${userId}`;
export const sessionRoom = (sessionId) => `session:${sessionId}`;

// Events carry IDs and states only. The browser reloads details through the API.
export const publish = (userId, event, payload) => realtimeEmitter.to(userRoom(userId)).emit(event, payload);

export const disconnectSession = (sessionId) => realtimeEmitter.in(sessionRoom(sessionId)).disconnectSockets(true);

export function disconnectUser(userId, exceptSessionId) {
  const sockets = realtimeEmitter.in(userRoom(userId));
  (exceptSessionId ? sockets.except(sessionRoom(exceptSessionId)) : sockets).disconnectSockets(true);
}
