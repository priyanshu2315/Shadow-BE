import * as summaryService from "../services/summary.service.js";

export async function list(req, res) {
  res.json({ data: await summaryService.list(req.user, req.validated.query) });
}

export async function get(req, res) {
  res.json({ data: await summaryService.get(req.user, req.validated.params.callId) });
}

export async function create(req, res) {
  res.status(202).json({ data: await summaryService.create(req.user, req.validated.params.callId) });
}

export async function retry(req, res) {
  res.status(202).json({ data: await summaryService.retry(req.user, req.validated.params.callId) });
}

export async function remove(req, res) {
  await summaryService.remove(req.user, req.validated.params.callId);
  res.status(204).end();
}
