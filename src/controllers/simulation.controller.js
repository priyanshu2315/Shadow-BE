import * as simulationService from "../services/simulation.service.js";

export async function get(req, res) {
  res.json({ data: await simulationService.get(req.user) });
}

export async function updateSettings(req, res) {
  res.json({ data: await simulationService.updateSettings(req.user, req.validated.body) });
}

export async function advanceClock(req, res) {
  res.status(202).json({ data: await simulationService.advanceClock(req.user, req.validated.body) });
}

export async function reset(req, res) {
  res.status(202).json({ data: await simulationService.reset(req.user, req.validated.body) });
}

export async function sendCallEvent(req, res) {
  res.json({ data: await simulationService.sendCallEvent(req.user, req.validated.params.id, req.validated.body) });
}
