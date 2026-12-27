import * as authEmailService from "../services/auth-email.service.js";

export const sendAuthEmail = (job) => authEmailService.sendEmail(job.data.userId, job.data.type);
