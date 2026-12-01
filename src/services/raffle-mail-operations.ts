import { createHash } from "node:crypto";
import type { Prisma } from "../generated/prisma/client.js";
import type { RaffleActor } from "../lib/raffle-access.js";
import { conflict, notFound, unprocessable } from "../lib/http-error.js";
import { chargeRaffleSend } from "./raffle-limits.js";
import { getPrisma } from "../db/prisma.js";
import { exchangeEmail } from "../lib/exchange-email.js";
import { formatDateLong } from "../lib/dates.js";
import {
  sendExchangeMail,
  exchangeMailConfigured,
  mailFailure,
} from "./exchange-mailer.js";
import type { TestMailInput } from "../schemas/raffles.js";
const payloadHash = (data: Prisma.InputJsonValue) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
export async function findRaffleOperation(
  db: Prisma.TransactionClient,
  actor: RaffleActor,
  requestId: string,
  kind: string,
  payload: Prisma.InputJsonValue,
) {
  // Prisma no puede deserializar void; el cast conserva el bloqueo transaccional.
  await db.$queryRawUnsafe(
    "SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text",
    requestId,
  );
  const row = await db.raffleMailOperation.findUnique({ where: { requestId } });
  if (!row) return null;
  if (actor.kind !== "superuser" && row.organizerId !== actor.id)
    throw notFound("Envío no encontrado.");
  if (row.kind !== kind || row.payloadHash !== payloadHash(payload))
    throw conflict("Esta orden ya se usó para otro envío.");
  return row;
}
export async function createRaffleOperation(
  db: Prisma.TransactionClient,
  actor: RaffleActor,
  requestId: string,
  kind: string,
  payload: Prisma.InputJsonValue,
) {
  await chargeRaffleSend(db, actor);
  return db.raffleMailOperation.create({
    data: {
      requestId,
      organizerId: actor.kind === "organizer" ? actor.id : null,
      kind,
      payloadHash: payloadHash(payload),
      payload,
      status: kind === "retry" ? "sent" : "sending",
      ...(kind === "retry" ? { completedAt: new Date() } : {}),
    },
  });
}
export function previewRaffleTest(input: TestMailInput) {
  return exchangeEmail({
    giverName: input.full_name,
    recipientName: input.recipient_name,
    giftSuggestions: input.gift_suggestions,
    eventName: input.name,
    dateLabel: input.event_date
      ? formatDateLong(input.event_date)
      : "Fecha por definir",
    rules: input.rules,
    profileUrl: null,
    isTest: true,
  });
}
export async function sendRaffleTest(input: TestMailInput, actor: RaffleActor) {
  if (!exchangeMailConfigured())
    throw unprocessable("El correo no está configurado.");
  const { request_id, ...payload } = input;
  const preview = previewRaffleTest(input);
  const result = await getPrisma().$transaction(async (tx) => {
    const existing = await findRaffleOperation(
      tx,
      actor,
      request_id,
      "test",
      payload,
    );
    if (existing) {
      if (
        existing.status === "sending" &&
        Date.now() - existing.createdAt.getTime() > 180000
      ) {
        await tx.raffleMailOperation.update({
          where: { id: existing.id },
          data: {
            status: "uncertain",
            lastError:
              "El administrador debe verificar si este correo fue enviado.",
          },
        });
        existing.status = "uncertain";
        existing.lastError =
          "El administrador debe verificar si este correo fue enviado.";
      }
      return { operation: existing, send: false };
    }
    return {
      operation: await createRaffleOperation(
        tx,
        actor,
        request_id,
        "test",
        payload,
      ),
      send: true,
    };
  });
  let operation = result.operation;
  if (result.send) {
    try {
      await sendExchangeMail({
        to: input.email,
        ...preview,
        messageId: "<love-test." + operation.id + "@gmail.com>",
      });
      operation = await getPrisma().raffleMailOperation.update({
        where: { id: operation.id },
        data: { status: "sent", completedAt: new Date(), lastError: null },
      });
    } catch (error) {
      const failure = mailFailure(error);
      await getPrisma().raffleMailOperation.updateMany({
        where: { id: operation.id, status: "sending" },
        data: { status: failure.status, lastError: failure.message },
      });
      operation = (await getPrisma().raffleMailOperation.findUnique({
        where: { id: operation.id },
      }))!;
    }
  }
  return {
    id: operation.id,
    status: operation.status,
    last_error: operation.lastError,
    preview,
  };
}
