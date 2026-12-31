import * as callEmailService from "../services/call-email.service.js";

export const sendMentionEmail = (job) => callEmailService.sendMention(job.data);
export const sendResultEmail = (job) => callEmailService.sendResult(job.data);
