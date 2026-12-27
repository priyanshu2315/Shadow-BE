import * as dashboardService from "../services/dashboard.service.js";

export async function get(req, res) {
  res.json({ data: await dashboardService.get(req.user) });
}
