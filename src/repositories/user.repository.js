import { prisma } from "../config/database.js";

const publicFields = {
  id: true,
  email: true,
  name: true,
  timezone: true,
  notifyOnCompletion: true,
  notifyOnFailure: true,
  mentionNames: true,
  mentionEmail: true,
  emailVerifiedAt: true,
  disabledAt: true,
  createdAt: true,
};

export const findById = (id) => prisma.user.findUnique({ where: { id }, select: publicFields });

export const findByEmail = (email) => prisma.user.findUnique({ where: { email }, select: publicFields });

export const findCredentialsByEmail = (email) =>
  prisma.user.findUnique({ where: { email }, select: { ...publicFields, passwordHash: true } });

export const findCredentialsById = (id) =>
  prisma.user.findUnique({ where: { id }, select: { id: true, passwordHash: true } });

export const existsAny = async () => (await prisma.user.findFirst({ select: { id: true } })) !== null;

// Returns null when the email is already used.
export async function create(data) {
  try {
    return await prisma.user.create({
      data: { ...data, simulationState: { create: {} } },
      select: publicFields,
    });
  } catch (error) {
    if (error.code === "P2002") return null;
    throw error;
  }
}

export const update = (id, data) => prisma.user.update({ where: { id }, data, select: publicFields });

// Changes the password and signs out every session except `keepSessionId`.
export const changePassword = (userId, passwordHash, now, keepSessionId) =>
  prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash }, select: { id: true } }),
    prisma.session.updateMany({
      where: { userId, revokedAt: null, ...(keepSessionId && { id: { not: keepSessionId } }) },
      data: { revokedAt: now },
    }),
    prisma.authToken.updateMany({
      where: { userId, type: { in: ["RESET_PASSWORD", "EMAIL_LINK"] }, usedAt: null },
      data: { usedAt: now },
    }),
  ]);
