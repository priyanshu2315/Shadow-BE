import * as bridgeConnectionService from "../services/bridge-connection.service.js";

export function getConfig(_req, res) {
  res.json({ data: bridgeConnectionService.getConfig() });
}

export async function getConnection(req, res) {
  res.json({ data: await bridgeConnectionService.getCurrent(req.user) });
}

export async function testConnection(req, res) {
  await bridgeConnectionService.test(req.validated.body);
  res.json({ data: { verified: true } });
}

export async function checkSavedConnection(req, res) {
  res.json({ data: await bridgeConnectionService.checkSaved(req.user) });
}

export async function saveConnection(req, res) {
  res.json({ data: await bridgeConnectionService.save(req.user, req.validated.body) });
}

export async function getImpact(req, res) {
  res.json({ data: await bridgeConnectionService.getImpact(req.user) });
}

export async function disconnect(req, res) {
  res.json({ data: await bridgeConnectionService.disconnect(req.user) });
}
