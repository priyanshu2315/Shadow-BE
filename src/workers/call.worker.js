import * as callExecutionService from "../services/call-execution.service.js";

export const runCallStep = (job) => callExecutionService.runQueuedStep(job.data);
