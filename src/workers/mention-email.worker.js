import * as mentionEmailService from "../services/mention-email.service.js";

export const sendMentionEmail = (job) => mentionEmailService.sendEmail(job.data.callId);
