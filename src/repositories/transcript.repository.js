import { prisma } from "../config/database.js";

export const add = (data) => prisma.transcriptPart.create({ data, select: { id: true } });

export const list = (callId) =>
  prisma.transcriptPart.findMany({
    where: { callId },
    select: { id: true, startedAt: true, endedAt: true, text: true },
    orderBy: [{ startedAt: "asc" }, { id: "asc" }],
  });
