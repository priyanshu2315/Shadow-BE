import * as simulationJobService from "../services/simulation-job.service.js";

export const runSimulationJob = (job) => simulationJobService.run(job.data.userId);
