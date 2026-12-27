import * as scheduleChangeService from "../services/schedule-change.service.js";
import * as scheduleService from "../services/schedule.service.js";

export async function list(req, res) {
  res.json({ data: await scheduleService.list(req.user, req.validated.query) });
}

export async function preview(req, res) {
  res.json({ data: await scheduleService.preview(req.user, req.validated.body) });
}

export async function create(req, res) {
  const { schedule, created } = await scheduleService.create(req.user, req.validated.body);
  res.status(created ? 201 : 200).json({ data: schedule });
}

export async function get(req, res) {
  res.json({ data: await scheduleService.get(req.user, req.validated.params.id) });
}

export async function getDuplicate(req, res) {
  res.json({ data: await scheduleService.getDuplicate(req.user, req.validated.params.id) });
}

export async function previewChange(req, res) {
  res.json({ data: await scheduleChangeService.previewChange(req.user, req.validated.params.id, req.validated.body) });
}

export async function update(req, res) {
  res.json({ data: await scheduleChangeService.update(req.user, req.validated.params.id, req.validated.body) });
}

export async function pause(req, res) {
  res.json({ data: await scheduleChangeService.pause(req.user, req.validated.params.id) });
}

export async function resume(req, res) {
  res.json({ data: await scheduleChangeService.resume(req.user, req.validated.params.id) });
}

export async function cancel(req, res) {
  res.json({ data: await scheduleChangeService.cancel(req.user, req.validated.params.id) });
}

export async function removeHistory(req, res) {
  res.json({ data: await scheduleChangeService.removeHistory(req.user, req.validated.params.id) });
}
