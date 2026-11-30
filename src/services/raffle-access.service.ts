import {
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { Prisma } from "../generated/prisma/client.js";
import type { Request, Response } from "express";
import { getPrisma } from "../db/prisma.js";
import { getEnv } from "../config/env.js";
import { identity } from "../middleware/auth.js";
import { HttpError, unprocessable } from "../lib/http-error.js";
import {
  credentialHash,
  privateHash,
  raffleIp,
  type RaffleActor,
} from "../lib/raffle-access.js";
import { raffleAccessEmail } from "../lib/raffle-access-email.js";
import { limitVerification } from "./raffle-limits.js";
import { exchangeMailConfigured, sendExchangeMail } from "./exchange-mailer.js";
function requireMail() {
  if (!exchangeMailConfigured())
    throw unprocessable(
      "El envío de correo no está configurado. Intenta más tarde.",
    );
}
const accessError = () =>
  new HttpError(
    401,
    "raffle_access",
    "El acceso venció o no es válido. Verifica tu correo o solicita un enlace de recuperación.",
  );
export async function raffleActor(
  req: Request,
  res: Response,
): Promise<RaffleActor> {
  const ipHash = raffleIp(req),
    admin = identity(res);
  if (admin?.role === "superuser")
    return { kind: "superuser", name: admin.name, ipHash };
  const token = req
    .header("authorization")
    ?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
  if (!token) throw accessError();
  const row = await getPrisma().raffleCredential.findUnique({
    where: { tokenHash: credentialHash(token) },
    include: { organizer: true },
  });
  if (
    !row ||
    row.kind !== "session" ||
    row.usedAt ||
    row.expiresAt <= new Date() ||
    !row.organizer
  )
    throw accessError();
  return {
    kind: "organizer",
    id: row.organizer.id,
    name: row.organizer.name,
    email: row.organizer.email,
    ipHash,
  };
}
export async function requestRaffleCode(
  input: { name: string; email: string },
  ipHash: string,
) {
  requireMail();
  const id = randomUUID(),
    code = String(randomInt(1000000)).padStart(6, "0");
  const expiresAt = new Date(Date.now() + 600000);
  await getPrisma().$transaction(async (tx) => {
    await limitVerification(tx, ipHash, privateHash("email:" + input.email));
    await tx.raffleCredential.create({
      data: {
        id,
        ...input,
        kind: "otp",
        tokenHash: privateHash(id + ":" + code),
        expiresAt,
      },
    });
  });
  try {
    await sendExchangeMail({
      to: input.email,
      ...raffleAccessEmail(input.name, "otp", code),
      messageId: "<love-access." + id + "@gmail.com>",
    });
  } catch {
    await getPrisma().raffleCredential.update({
      where: { id },
      data: { expiresAt: new Date() },
    });
    throw unprocessable(
      "No pudimos enviar el código. Espera un minuto antes de solicitar otro.",
    );
  }
  return { challenge_id: id, expires_at: expiresAt.toISOString() };
}
async function createSession(
  db: Prisma.TransactionClient,
  organizer: { id: string; name: string; email: string },
) {
  const token = randomBytes(32).toString("hex"),
    expiresAt = new Date(Date.now() + 30 * 86400000);
  await db.raffleCredential.create({
    data: {
      organizerId: organizer.id,
      email: organizer.email,
      kind: "session",
      tokenHash: credentialHash(token),
      expiresAt,
    },
  });
  return {
    token,
    expires_at: expiresAt.toISOString(),
    organizer: { name: organizer.name, email: organizer.email },
  };
}
export async function verifyRaffleCode(id: string, code: string) {
  const result = await getPrisma().$transaction(async (tx) => {
    await tx.$queryRawUnsafe(
      "SELECT id FROM raffle_credentials WHERE id=$1::uuid FOR UPDATE",
      id,
    );
    const row = await tx.raffleCredential.findUnique({ where: { id } });
    if (
      !row ||
      row.kind !== "otp" ||
      row.usedAt ||
      row.expiresAt <= new Date() ||
      row.attempts >= 5
    )
      return null;
    await tx.raffleCredential.update({
      where: { id },
      data: { attempts: { increment: 1 } },
    });
    if (
      !timingSafeEqual(
        Buffer.from(row.tokenHash, "hex"),
        Buffer.from(privateHash(id + ":" + code), "hex"),
      )
    )
      return null;
    await tx.raffleCredential.update({
      where: { id },
      data: { usedAt: new Date() },
    });
    const organizer = await tx.raffleOrganizer.upsert({
      where: { email: row.email },
      create: { name: row.name!, email: row.email },
      update: { name: row.name! },
    });
    return createSession(tx, organizer);
  });
  if (!result) throw accessError();
  return result;
}
export async function recoverRaffles(email: string, ipHash: string) {
  requireMail();
  const db = getPrisma();
  const result = await db.$transaction(async (tx) => {
    await limitVerification(tx, ipHash, privateHash("email:" + email));
    const organizer = await tx.raffleOrganizer.findUnique({ where: { email } });
    if (!organizer) return null;
    const token = randomBytes(32).toString("hex"),
      id = randomUUID();
    await tx.raffleCredential.create({
      data: {
        id,
        organizerId: organizer.id,
        email,
        kind: "recovery",
        tokenHash: credentialHash(token),
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    return { organizer, id, token };
  });
  if (result) {
    const { organizer, id, token } = result;
    const url = getEnv().FRONTEND_URL + "/sorteos/acceso#token=" + token;
    try {
      await sendExchangeMail({
        to: email,
        ...raffleAccessEmail(organizer.name, "recovery", url),
        messageId: "<love-recovery." + id + "@gmail.com>",
      });
    } catch {
      await db.raffleCredential.update({
        where: { id },
        data: { expiresAt: new Date() },
      });
    }
  }
  return {
    message:
      "Si ese correo tiene sorteos guardados, recibirá un enlace privado para recuperarlos.",
  };
}
export async function redeemRaffleAccess(token: string) {
  const hash = credentialHash(token);
  const result = await getPrisma().$transaction(async (tx) => {
    await tx.$queryRawUnsafe(
      "SELECT id FROM raffle_credentials WHERE token_hash=$1 FOR UPDATE",
      hash,
    );
    const row = await tx.raffleCredential.findUnique({
      where: { tokenHash: hash },
      include: { organizer: true },
    });
    if (
      !row ||
      row.kind !== "recovery" ||
      row.usedAt ||
      row.expiresAt <= new Date() ||
      !row.organizer
    )
      return null;
    await tx.raffleCredential.update({
      where: { id: row.id },
      data: { usedAt: new Date() },
    });
    return createSession(tx, row.organizer);
  });
  if (!result) throw accessError();
  return result;
}
