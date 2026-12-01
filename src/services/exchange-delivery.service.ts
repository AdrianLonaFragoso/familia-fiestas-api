import { randomUUID } from "node:crypto";
import { getPrisma } from "../db/prisma.js";
import type {
  Prisma,
  ExchangeAssignment,
  ExchangeDraw,
  ExchangeMailDelivery,
} from "../generated/prisma/client.js";
import { assertDrawAccess, type RaffleActor } from "../lib/raffle-access.js";
import { conflict, notFound, unprocessable } from "../lib/http-error.js";
import { drawEmail } from "../serializers/exchange.js";
import { serializeDelivery } from "../serializers/exchange-delivery.js";
import {
  exchangeMailConfigured,
  sendExchangeMail,
  mailFailure,
} from "./exchange-mailer.js";
import {
  findRaffleOperation,
  createRaffleOperation,
} from "./raffle-mail-operations.js";
import type { ResendMailInput } from "../schemas/raffles.js";
type DB = Prisma.TransactionClient;
const transactionOptions = { maxWait: 5000, timeout: 15000 };
export async function claimDelivery(
  db: DB,
  assignment: ExchangeAssignment,
  actor: RaffleActor,
  kind: string,
  options: {
    email?: string;
    operationId?: string;
    profileUpdated?: boolean;
    previousChecked?: boolean;
  } = {},
) {
  const id = randomUUID(),
    now = new Date(),
    email = options.email ?? assignment.deliveryEmail ?? assignment.giverEmail;
  const delivery = await db.exchangeMailDelivery.create({
    data: {
      id,
      assignmentId: assignment.id,
      attempt: assignment.attempts + 1,
      kind,
      email,
      requestedBy: actor.name,
      operationId: options.operationId ?? null,
      profileUpdated: options.profileUpdated ?? false,
      previousChecked: options.previousChecked ?? false,
      messageId: `<eventos-love.delivery.${id}@gmail.com>`,
      createdAt: now,
    },
  });
  const updated = await db.exchangeAssignment.update({
    where: { id: assignment.id },
    data: {
      status: "sending",
      attempts: { increment: 1 },
      attemptedAt: now,
      lastError: null,
      ...(options.email ? { deliveryEmail: email } : {}),
    },
  });
  return { assignment: updated, delivery };
}
/** Expirar un reclamo no reenvía: exige revisión explícita antes de otro intento. */
export async function expireDelivery(db: DB, assignment: ExchangeAssignment) {
  if (
    assignment.status !== "sending" ||
    !assignment.attemptedAt ||
    Date.now() - assignment.attemptedAt.getTime() <= 180000
  )
    return false;
  const lastError =
    "El envío quedó interrumpido. Comprueba Enviados en Gmail antes de repetirlo.";
  await db.exchangeAssignment.update({
    where: { id: assignment.id },
    data: { status: "uncertain", lastError },
  });
  const delivery = await db.exchangeMailDelivery.findUnique({
    where: {
      assignmentId_attempt: {
        assignmentId: assignment.id,
        attempt: assignment.attempts,
      },
    },
  });
  if (delivery) {
    await db.exchangeMailDelivery.update({
      where: { id: delivery.id },
      data: { status: "uncertain", lastError },
    });
    if (delivery.operationId)
      await db.raffleMailOperation.update({
        where: { id: delivery.operationId },
        data: { status: "uncertain", lastError },
      });
  }
  return true;
}
export async function deliverResult(
  draw: ExchangeDraw,
  assignment: ExchangeAssignment,
  delivery: ExchangeMailDelivery,
) {
  let status = "sent",
    lastError: string | null = null;
  try {
    await sendExchangeMail({
      to: delivery.email,
      ...drawEmail(draw, assignment),
      messageId: delivery.messageId,
    });
  } catch (error) {
    const failure = mailFailure(error);
    status = failure.status;
    lastError = failure.message;
  }
  // Si falla la persistencia tras SMTP, permanece sending; otra petición nunca lo reenvía automáticamente.
  await getPrisma().$transaction(async (tx) => {
    const now = new Date();
    await tx.exchangeMailDelivery.update({
      where: { id: delivery.id },
      data: { status, lastError, completedAt: now },
    });
    await tx.exchangeAssignment.updateMany({
      where: {
        id: assignment.id,
        attempts: delivery.attempt,
        status: { in: ["sending", "uncertain"] },
      },
      data: {
        status,
        lastError,
        messageId: delivery.messageId,
        ...(status === "sent" ? { sentAt: now } : {}),
      },
    });
    if (delivery.operationId)
      await tx.raffleMailOperation.update({
        where: { id: delivery.operationId },
        data: { status, lastError, completedAt: now },
      });
  }, transactionOptions);
}
async function authorized(
  db: DB,
  id: string,
  assignmentId: string,
  actor: RaffleActor,
) {
  const draw = await db.exchangeDraw.findUnique({ where: { id } });
  if (!draw) throw notFound("Sorteo no encontrado.");
  assertDrawAccess(draw, actor);
  if (!draw.lockedAt)
    throw conflict("Confirma el resultado antes de gestionar sus correos.");
  const assignment = await db.exchangeAssignment.findFirst({
    where: { id: assignmentId, drawId: id },
  });
  if (!assignment) throw notFound("Asignación no encontrada.");
  return { draw, assignment };
}
export async function deliveryHistory(
  id: string,
  assignmentId: string,
  actor: RaffleActor,
) {
  const db = getPrisma();
  await db.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(
      "SELECT id FROM exchange_draws WHERE id=$1::uuid FOR UPDATE",
      id,
    );
    const { assignment } = await authorized(tx, id, assignmentId, actor);
    await expireDelivery(tx, assignment);
  }, transactionOptions);
  const { draw, assignment } = await authorized(db, id, assignmentId, actor);
  const canUpdateProfile =
    actor.kind === "superuser" && !!draw.eventId && !!assignment.giverId;
  const guest = canUpdateProfile
    ? await db.guest.findUnique({
        where: { id: assignment.giverId! },
        select: { email: true },
      })
    : null;
  const rows = await db.exchangeMailDelivery.findMany({
    where: { assignmentId },
    orderBy: { attempt: "desc" },
  });
  return {
    giver_name: assignment.giverName,
    delivery_email: assignment.deliveryEmail ?? assignment.giverEmail,
    profile_email: guest?.email ?? null,
    can_update_profile: canUpdateProfile,
    can_resend:
      ["sent", "failed", "uncertain"].includes(assignment.status) &&
      assignment.attempts > 0,
    needs_verification: assignment.status === "uncertain",
    status: assignment.status,
    entries: rows.map(serializeDelivery),
  };
}
export async function resendResult(
  id: string,
  assignmentId: string,
  input: ResendMailInput,
  actor: RaffleActor,
) {
  const claimed = await getPrisma().$transaction(async (tx) => {
    await tx.$queryRawUnsafe(
      "SELECT id FROM exchange_draws WHERE id=$1::uuid FOR UPDATE",
      id,
    );
    const { draw, assignment } = await authorized(tx, id, assignmentId, actor);
    const payload = {
      draw_id: id,
      assignment_id: assignmentId,
      email: input.email,
      update_profile: input.update_profile,
      checked_previous_delivery: input.checked_previous_delivery,
    };
    const existing = await findRaffleOperation(
      tx,
      actor,
      input.request_id,
      "resend",
      payload,
    );
    if (existing) {
      const delivery = await tx.exchangeMailDelivery.findUnique({
        where: { operationId: existing.id },
      });
      if (!delivery) throw conflict("Esta orden no tiene un envío disponible.");
      await expireDelivery(tx, assignment);
      return { send: false, draw, assignment, delivery };
    }
    if (await expireDelivery(tx, assignment)) return null;
    if (assignment.status === "sending")
      throw conflict(
        "Este correo ya tiene un envío en proceso. Consulta el historial antes de continuar.",
      );
    if (
      !["sent", "failed", "uncertain"].includes(assignment.status) ||
      assignment.attempts < 1
    )
      throw conflict(
        "Inicia primero el envío de este resultado desde el lote.",
      );
    if (
      assignment.status === "uncertain" &&
      (actor.kind !== "superuser" || !input.checked_previous_delivery)
    )
      throw unprocessable(
        "El superusuario debe revisar Enviados en Gmail y confirmar la comprobación antes de repetir este correo.",
      );
    if (!exchangeMailConfigured())
      throw unprocessable("El correo no está configurado.");
    if (input.update_profile) {
      if (actor.kind !== "superuser" || !draw.eventId || !assignment.giverId)
        throw unprocessable(
          "Este resultado no permite actualizar un perfil de invitado.",
        );
      const duplicate = await tx.guest.findFirst({
        where: {
          email: { equals: input.email, mode: "insensitive" },
          id: { not: assignment.giverId },
        },
        select: { id: true },
      });
      if (duplicate)
        throw conflict(
          "Ese correo ya pertenece a otro invitado. Puedes cambiar solo el destino de envío o revisar el perfil.",
        );
      await tx.guest.update({
        where: { id: assignment.giverId },
        data: { email: input.email },
      });
    }
    const operation = await createRaffleOperation(
      tx,
      actor,
      input.request_id,
      "resend",
      payload,
    );
    const result = await claimDelivery(tx, assignment, actor, "resend", {
      email: input.email,
      operationId: operation.id,
      profileUpdated: input.update_profile,
      previousChecked: input.checked_previous_delivery,
    });
    return { draw, ...result, send: true };
  }, transactionOptions);
  if (!claimed)
    throw conflict(
      "El envío anterior quedó por verificar. Abre el historial y comprueba Enviados antes de volver a intentar.",
    );
  if (claimed.send)
    await deliverResult(claimed.draw, claimed.assignment, claimed.delivery);
  const row = await getPrisma().exchangeMailDelivery.findUnique({
    where: { id: claimed.delivery.id },
  });
  return serializeDelivery(row!);
}
