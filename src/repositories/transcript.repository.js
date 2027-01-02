import { prisma } from "../config/database.js";

export const add = (data) => prisma.transcriptPart.create({ data, select: { id: true } });

export const exists = async (callId) =>
  (await prisma.transcriptPart.findFirst({ where: { callId }, select: { id: true } })) !== null;

export const list = (callId) =>
  prisma.transcriptPart.findMany({
    where: { callId },
    select: { id: true, startedAt: true, endedAt: true, speaker: true, text: true },
    orderBy: [{ startedAt: "asc" }, { id: "asc" }],
  });
