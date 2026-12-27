import * as summaryService from "../services/summary.service.js";

export const generateSummary = (job) => summaryService.generate(job.data.callId);
