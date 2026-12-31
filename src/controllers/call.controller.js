import * as callService from "../services/call.service.js";

export async function list(req, res) {
  res.json({ data: await callService.list(req.user, req.validated.query) });
}

export async function get(req, res) {
  res.json({ data: await callService.get(req.user, req.validated.params.id) });
}

export async function getLink(req, res) {
  const meetingUrl = await callService.getLink(req.user, req.validated.params.id);
  res.set("Cache-Control", "no-store").json({ data: { meetingUrl } });
}

export async function getTranscript(req, res) {
  const transcript = await callService.getTranscript(req.user, req.validated.params.id);
  res.set("Cache-Control", "no-store").json({ data: transcript });
}

export async function update(req, res) {
  res.json({ data: await callService.update(req.user, req.validated.params.id, req.validated.body) });
}

export async function skip(req, res) {
  res.json({ data: await callService.skip(req.user, req.validated.params.id) });
}

export async function leave(req, res) {
  res.json({ data: await callService.leave(req.user, req.validated.params.id) });
}

export async function remove(req, res) {
  await callService.remove(req.user, req.validated.params.id);
  res.status(204).end();
}
