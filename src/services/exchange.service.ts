import { createHash, randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { getPrisma } from "../db/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { conflict, notFound, unprocessable } from "../lib/http-error.js";
import {
  isChildGuest,
  normalizeEmail,
  registrationExchangeEnabled,
} from "../lib/event-rules.js";
import { dateOnly } from "../lib/dates.js";
import { giftLinksHtml } from "../lib/exchange-email.js";
import { serializeExchangeCard } from "../serializers/exchange-card.js";
import { drawEmail, view } from "../serializers/exchange.js";
import {
  exchangeMailConfigured,
  mailFailure,
  sendExchangeMail,
} from "./exchange-mailer.js";

import {
  assertDrawAccess,
  rootRaffleActor,
  type RaffleActor,
} from "../lib/raffle-access.js";
import { manualDrawSchema, type ManualDrawInput } from "../schemas/raffles.js";
import { chargeRaffleSend } from "./raffle-limits.js";
import {
  findRaffleOperation,
  createRaffleOperation,
} from "./raffle-mail-operations.js";
type Participant = {
  id: string;
  name: string;
  email: string;
  gifts: string;
  issues: string[];
};
type RaffleSource = {
  event: {
    id: string | null;
    name: string;
    eventDate: Date | null;
    exchangeRules: string | null;
  };
  participants: Participant[];
  issues: string[];
  hash: string;
};
type Database = Prisma.TransactionClient;
const transactionOptions = { maxWait: 5000, timeout: 15000 };
const include = { assignments: { orderBy: { position: "asc" as const } } };
async function source(db: Database, eventId: string): Promise<RaffleSource> {
  const event = await db.event.findUnique({ where: { id: eventId } });
  if (!event) throw notFound("Evento no encontrado.");
  const rows = await db.eventGuest.findMany({
    where: { eventId, participatesInExchange: true },
    include: {
      guest: { select: { id: true, fullName: true, email: true, tag: true } },
    },
    orderBy: { guestId: "asc" },
  });
  const issues: string[] = [];
  if (!registrationExchangeEnabled(event))
    issues.push(
      "El intercambio debe estar activo en Navidad, el 24 de diciembre.",
    );
  if (rows.length < 2) issues.push("Se necesitan al menos dos participantes.");
  const emails = new Set<string>();
  const participants = rows.map((row) => {
    const errors: string[] = [];
    const email = row.guest.email ? normalizeEmail(row.guest.email) : "";
    if (isChildGuest(row.guest)) errors.push("Solo participan adultos.");
    if (row.status !== "confirmed") errors.push("Falta confirmar asistencia.");
    if (!z.string().email().safeParse(email).success)
      errors.push("Falta un correo válido.");
    if (email && emails.has(email))
      errors.push("El correo está repetido entre participantes.");
    emails.add(email);
    if (!row.giftSuggestions?.trim())
      errors.push("Faltan las opciones de regalo.");
    if (errors.length)
      issues.push(`${row.guest.fullName}: ${errors.join(" ")}`);
    return {
      id: row.guest.id,
      name: row.guest.fullName,
      email,
      gifts: row.giftSuggestions?.trim() ?? "",
      issues: errors,
    };
  });
  const hash = createHash("sha256")
    .update(
      JSON.stringify({
        id: event.id,
        name: event.name,
        date: dateOnly(event.eventDate),
        rules: event.exchangeRules,
        enabled: event.giftExchangeEnabled,
        participants,
        issues,
      }),
    )
    .digest("hex");
  return { event, participants, issues, hash };
}
async function lockEvent(db: Database, eventId: string) {
  await db.$queryRaw`SELECT id FROM events WHERE id=${eventId}::uuid FOR UPDATE`;
  await db.$queryRaw`SELECT g.id FROM guests g JOIN event_guests e ON e.guest_id=g.id WHERE e.event_id=${eventId}::uuid AND e.participates_in_exchange=true ORDER BY g.id FOR SHARE OF g`;
}
function ensureReady(data: RaffleSource) {
  if (data.issues.length)
    throw unprocessable("Corrige los datos antes de sortear o enviar.", {
      issues: data.issues,
    });
}
export function randomRecipients(ids: string[]) {
  if (ids.length < 2 || new Set(ids).size !== ids.length)
    throw unprocessable("Se necesitan al menos dos personas distintas.");
  for (let round = 0; round < 512; round++) {
    const shuffled = [...ids];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    if (shuffled.every((id, i) => id !== ids[i])) return shuffled;
  }
  throw conflict("No se pudo completar el sorteo. Intenta de nuevo.");
}
async function findDraw(
  db: Database,
  id: string,
  actor: RaffleActor = rootRaffleActor,
) {
  const draw = await db.exchangeDraw.findUnique({ where: { id }, include });
  if (!draw) throw notFound("Sorteo no encontrado.");
  assertDrawAccess(draw, actor);
  return draw;
}
function draftChanges(
  draw: Awaited<ReturnType<typeof findDraw>>,
  data: RaffleSource,
) {
  const stale = !draw.lockedAt && draw.snapshotHash !== data.hash;
  if (!stale)
    return { stale: false, can_refresh: false, refresh_issues: [] as string[] };
  const ids = new Set(data.participants.map((p) => p.id));
  const givers = draw.assignments.map((a) => a.giverRef ?? a.giverId);
  const recipients = draw.assignments.map(
    (a) => a.recipientRef ?? a.recipientId,
  );
  const sameParticipants =
    draw.assignments.length === ids.size &&
    new Set(givers).size === ids.size &&
    new Set(recipients).size === ids.size &&
    [...givers, ...recipients].every((id) => id !== null && ids.has(id));
  const issues = sameParticipants
    ? data.issues
    : [
        "La lista de participantes cambió. Hay que volver a sortear para incluir a todos.",
      ];
  return {
    stale: true,
    can_refresh: issues.length === 0,
    refresh_issues: issues,
  };
}
export async function exchangeOverview(eventId: string) {
  const db = getPrisma();
  const data = await source(db, eventId);
  const draw = await db.exchangeDraw.findUnique({
    where: { eventId },
    include,
  });
  return {
    event_id: eventId,
    event_name: data.event.name,
    participants: data.participants.map((p) => ({
      id: p.id,
      full_name: p.name,
      email: p.email,
      gift_suggestions: p.gifts,
      issues: p.issues,
    })),
    issues: data.issues,
    can_sort: data.issues.length === 0 && !draw?.lockedAt,
    mail_configured: exchangeMailConfigured(),
    draw: draw ? view(draw, draftChanges(draw, data)) : null,
  };
}
export async function generateExchange(
  eventId: string,
  expectedRevision: number,
  sortedBy: string,
  actor: RaffleActor = rootRaffleActor,
) {
  if (actor.kind !== "superuser") throw notFound("Evento no encontrado.");
  const id = await getPrisma().$transaction(async (tx) => {
    await lockEvent(tx, eventId);
    const data = await source(tx, eventId);
    ensureReady(data);
    const current = await tx.exchangeDraw.findUnique({ where: { eventId } });
    if (current?.lockedAt)
      throw conflict("El sorteo ya se publicó y no puede repetirse.");
    if ((current?.revision ?? 0) !== expectedRevision)
      throw conflict(
        "Otra pestaña cambió el sorteo. Recarga antes de continuar.",
      );
    const recipients = randomRecipients(data.participants.map((p) => p.id));
    const info = {
      snapshotHash: data.hash,
      eventName: data.event.name,
      eventDate: data.event.eventDate,
      exchangeRules: data.event.exchangeRules,
      sortedBy,
    };
    const draw = current
      ? await tx.exchangeDraw.update({
          where: { id: current.id },
          data: { ...info, revision: { increment: 1 } },
        })
      : await tx.exchangeDraw.create({ data: { ...info, eventId } });
    if (current)
      await tx.exchangeAssignment.deleteMany({ where: { drawId: draw.id } });
    await tx.exchangeAssignment.createMany({
      data: data.participants.map((giver, i) => {
        const recipient = data.participants.find(
          (p) => p.id === recipients[i],
        )!;
        return {
          id: randomUUID(),
          drawId: draw.id,
          giverId: giver.id,
          recipientId: recipient.id,
          giverRef: giver.id,
          recipientRef: recipient.id,
          giverName: giver.name,
          giverEmail: giver.email,
          recipientName: recipient.name,
          giftSuggestions: recipient.gifts,
          position: i,
        };
      }),
    });
    return draw.id;
  }, transactionOptions);
  return getExchange(id, actor);
}
export async function getExchange(
  id: string,
  actor: RaffleActor = rootRaffleActor,
) {
  const db = getPrisma();
  const draw = await findDraw(db, id, actor);
  const changes = draw.lockedAt
    ? undefined
    : draftChanges(draw, await drawSource(db, draw));
  return view(draw, changes);
}
export async function refreshExchange(
  id: string,
  revision: number,
  actor: RaffleActor,
) {
  await getPrisma().$transaction(async (tx) => {
    const initial = await findDraw(tx, id, actor);
    if (initial.eventId) await lockEvent(tx, initial.eventId);
    await tx.$queryRawUnsafe(
      "SELECT id FROM exchange_draws WHERE id=$1::uuid FOR UPDATE",
      id,
    );
    const draw = await findDraw(tx, id, actor);
    if (draw.revision !== revision)
      throw conflict("El sorteo cambió. Revisa la versión actual.");
    if (draw.lockedAt)
      throw conflict(
        "El resultado ya está confirmado y no se puede actualizar.",
      );
    const data = await drawSource(tx, draw);
    const changes = draftChanges(draw, data);
    if (!changes.stale) return;
    if (!changes.can_refresh) throw conflict(changes.refresh_issues.join(" "));
    const participants = new Map(data.participants.map((p) => [p.id, p]));
    for (const assignment of draw.assignments) {
      const giver = participants.get(
        (assignment.giverRef ?? assignment.giverId)!,
      )!;
      const recipient = participants.get(
        (assignment.recipientRef ?? assignment.recipientId)!,
      )!;
      await tx.exchangeAssignment.update({
        where: { id: assignment.id },
        data: {
          giverName: giver.name,
          giverEmail: giver.email,
          recipientName: recipient.name,
          giftSuggestions: recipient.gifts,
        },
      });
    }
    await tx.exchangeDraw.update({
      where: { id },
      data: {
        snapshotHash: data.hash,
        eventName: data.event.name,
        eventDate: data.event.eventDate,
        exchangeRules: data.event.exchangeRules,
        revision: { increment: 1 },
      },
    });
  }, transactionOptions);
  return getExchange(id, actor);
}
export async function confirmExchange(
  id: string,
  revision: number,
  actor: RaffleActor = rootRaffleActor,
) {
  await getPrisma().$transaction(async (tx) => {
    const initial = await findDraw(tx, id, actor);
    if (initial.eventId) await lockEvent(tx, initial.eventId);
    else
      await tx.$queryRawUnsafe(
        "SELECT id FROM exchange_draws WHERE id=$1::uuid FOR UPDATE",
        id,
      );
    const draw = await findDraw(tx, id, actor);
    if (draw.revision !== revision)
      throw conflict("El sorteo cambió. Revisa la versión actual.");
    if (draw.lockedAt) return;
    const data = await drawSource(tx, draw);
    ensureReady(data);
    const changes = draftChanges(draw, data);
    if (changes.stale)
      throw conflict(
        changes.can_refresh
          ? "Los datos cambiaron. Actualiza los datos sin cambiar los emparejamientos y vuelve a revisar antes de confirmar."
          : changes.refresh_issues.join(" "),
      );
    await tx.exchangeDraw.update({
      where: { id },
      data: { lockedAt: new Date() },
    });
  }, transactionOptions);
  return getExchange(id, actor);
}
export async function startExchange(
  id: string,
  revision: number,
  actor: RaffleActor = rootRaffleActor,
) {
  if (!exchangeMailConfigured())
    throw unprocessable(
      "Falta configurar el correo del backend antes de enviar.",
    );
  // Los clientes anteriores ya confirmaban explícitamente al pulsar Enviar.
  const initial = await findDraw(getPrisma(), id, actor);
  if (!initial.lockedAt) await confirmExchange(id, revision, actor);
  await getPrisma().$transaction(async (tx) => {
    await tx.$queryRawUnsafe(
      "SELECT id FROM exchange_draws WHERE id=$1::uuid FOR UPDATE",
      id,
    );
    const draw = await findDraw(tx, id, actor);
    if (draw.revision !== revision)
      throw conflict("El sorteo cambió. Revisa la versión actual.");
    if (!draw.lockedAt)
      throw conflict(
        "Confirma el resultado antes de iniciar el envío de correos.",
      );
    if (draw.mailStartedAt) return;
    await chargeRaffleSend(tx, actor);
    await tx.exchangeDraw.update({
      where: { id },
      data: {
        mailStartedAt: new Date(),
        ...(actor.kind === "organizer" ? { quotaChargedAt: new Date() } : {}),
      },
    });
  }, transactionOptions);
  return getExchange(id, actor);
}
/** Una orden del superusuario reclama un único correo. Ninguna tarea de envío queda fuera de la petición. */
export async function sendNextExchange(
  id: string,
  actor: RaffleActor = rootRaffleActor,
) {
  const claimed = await getPrisma().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM exchange_draws WHERE id=${id}::uuid FOR UPDATE`;
    const draw = await findDraw(tx, id, actor);
    if (!draw.lockedAt)
      throw conflict("Revisa y confirma el sorteo antes de enviar.");
    if (!draw.mailStartedAt)
      throw conflict("Pulsa Enviar correos para iniciar el lote confirmado.");
    const active = draw.assignments.find((a) => a.status === "sending");
    if (active) {
      if (
        active.attemptedAt &&
        Date.now() - active.attemptedAt.getTime() > 180000
      )
        await tx.exchangeAssignment.update({
          where: { id: active.id },
          data: {
            status: "uncertain",
            lastError:
              "El envío quedó interrumpido. Comprueba Enviados en Gmail antes de repetirlo.",
          },
        });
      return null;
    }
    const next = draw.assignments.find((a) => a.status === "pending");
    if (!next) return null;
    const assignment = await tx.exchangeAssignment.update({
      where: { id: next.id },
      data: {
        status: "sending",
        attempts: { increment: 1 },
        attemptedAt: new Date(),
        lastError: null,
      },
    });
    return { draw, assignment };
  }, transactionOptions);
  if (claimed) {
    const { draw, assignment } = claimed;
    const messageId = `<eventos-love.${assignment.id}@gmail.com>`;
    try {
      await sendExchangeMail({
        to: assignment.giverEmail,
        ...drawEmail(draw, assignment),
        messageId,
      });
      await getPrisma().exchangeAssignment.update({
        where: { id: assignment.id },
        data: {
          status: "sent",
          sentAt: new Date(),
          messageId,
          lastError: null,
        },
      });
    } catch (error) {
      const failure = mailFailure(error);
      await getPrisma().exchangeAssignment.updateMany({
        where: { id: assignment.id, status: "sending" },
        data: { status: failure.status, lastError: failure.message, messageId },
      });
    }
  }
  return getExchange(id, actor);
}
export async function retryExchangeMail(
  id: string,
  assignmentId: string,
  action: "retry" | "mark-sent",
  actor: RaffleActor = rootRaffleActor,
  requestId?: string,
) {
  await getPrisma().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM exchange_draws WHERE id=${id}::uuid FOR UPDATE`;
    const draw = await findDraw(tx, id, actor);
    if (!draw.lockedAt) throw conflict("El sorteo aún es un borrador.");
    const assignment = draw.assignments.find((a) => a.id === assignmentId);
    if (!assignment) throw notFound("Correo no encontrado.");
    const operationPayload = {
      draw_id: id,
      assignment_id: assignmentId,
      action,
    };
    if (actor.kind === "organizer") {
      if (!requestId)
        throw unprocessable("Falta el identificador de la orden.");
      const existing = await findRaffleOperation(
        tx,
        actor,
        requestId,
        "retry",
        operationPayload,
      );
      if (existing) return;
    }
    if (!["failed", "uncertain"].includes(assignment.status))
      throw conflict("Este correo no admite esa acción.");
    if (actor.kind !== "superuser" && assignment.status === "uncertain")
      throw unprocessable(
        "El administrador de Eventos LOVE debe verificar este envío antes de repetirlo.",
      );
    if (action === "mark-sent" && assignment.status !== "uncertain")
      throw conflict("Solo se pueden confirmar manualmente envíos inciertos.");
    if (actor.kind === "organizer")
      await createRaffleOperation(
        tx,
        actor,
        requestId!,
        "retry",
        operationPayload,
      );
    await tx.exchangeAssignment.update({
      where: { id: assignmentId },
      data:
        action === "mark-sent"
          ? { status: "sent", sentAt: new Date(), lastError: null }
          : { status: "pending", lastError: null },
    });
  }, transactionOptions);
  return getExchange(id, actor);
}
export async function ownExchangeResults(guestId: string) {
  const rows = await getPrisma().exchangeAssignment.findMany({
    where: {
      giverId: guestId,
      draw: { lockedAt: { not: null }, eventId: { not: null } },
    },
    include: { draw: true },
    orderBy: { position: "asc" },
  });
  return rows.map((row) => ({
    event_id: row.draw.eventId!,
    event_name: row.draw.eventName,
    recipient_name: row.recipientName,
    gift_suggestions: row.giftSuggestions,
    gift_html: giftLinksHtml(row.giftSuggestions),
    published_at: row.draw.lockedAt!.toISOString(),
  }));
}

function manualSource(draw: {
  eventName: string;
  eventDate: Date | null;
  exchangeRules: string | null;
  manualParticipants: Prisma.JsonValue | null;
}): RaffleSource {
  const input = manualDrawSchema.parse({
    name: draw.eventName,
    event_date: draw.eventDate ? dateOnly(draw.eventDate) : null,
    rules: draw.exchangeRules,
    participants: draw.manualParticipants,
  });
  const participants = input.participants.map((p) => ({
    id: p.id!,
    name: p.full_name,
    email: p.email,
    gifts: p.gift_suggestions,
    issues: [],
  }));
  const hash = createHash("sha256")
    .update(
      JSON.stringify({
        name: input.name,
        date: input.event_date,
        rules: input.rules,
        participants,
      }),
    )
    .digest("hex");
  return {
    event: {
      id: null,
      name: input.name,
      eventDate: draw.eventDate,
      exchangeRules: input.rules,
    },
    participants,
    issues: [],
    hash,
  };
}
async function drawSource(
  db: Database,
  draw: Awaited<ReturnType<typeof findDraw>>,
) {
  return draw.eventId ? source(db, draw.eventId) : manualSource(draw);
}
export async function generateManualDraw(
  input: ManualDrawInput,
  actor: RaffleActor,
  id?: string,
  revision = 0,
) {
  const result = await getPrisma().$transaction(async (tx) => {
    if (id) {
      await tx.$queryRawUnsafe(
        "SELECT id FROM exchange_draws WHERE id=$1::uuid FOR UPDATE",
        id,
      );
      const current = await findDraw(tx, id, actor);
      if (current.eventId)
        throw unprocessable("Este sorteo utiliza un evento.");
      if (current.lockedAt)
        throw conflict(
          "El sorteo ya se publicó y no puede editarse ni repetirse.",
        );
      if (current.revision !== revision)
        throw conflict(
          "Otra pestaña cambió el sorteo. Recarga para continuar.",
        );
    }
    const participants = input.participants.map((p) => ({
      ...p,
      id: p.id ?? randomUUID(),
    }));
    const values = {
      eventName: input.name,
      eventDate: input.event_date
        ? new Date(input.event_date + "T12:00:00Z")
        : null,
      exchangeRules: input.rules,
      manualParticipants: participants,
      sortedBy: actor.name,
    };
    const data = manualSource(values);
    const info = { ...values, snapshotHash: data.hash };
    const draw = id
      ? await tx.exchangeDraw.update({
          where: { id },
          data: { ...info, revision: { increment: 1 } },
        })
      : await tx.exchangeDraw.create({
          data: {
            ...info,
            organizerId: actor.kind === "organizer" ? actor.id : null,
          },
        });
    await tx.exchangeAssignment.deleteMany({ where: { drawId: draw.id } });
    const recipients = randomRecipients(data.participants.map((p) => p.id));
    await tx.exchangeAssignment.createMany({
      data: data.participants.map((giver, i) => {
        const recipient = data.participants.find(
          (p) => p.id === recipients[i],
        )!;
        return {
          id: randomUUID(),
          drawId: draw.id,
          giverRef: giver.id,
          recipientRef: recipient.id,
          giverName: giver.name,
          giverEmail: giver.email,
          recipientName: recipient.name,
          giftSuggestions: recipient.gifts,
          position: i,
        };
      }),
    });
    return draw.id;
  }, transactionOptions);
  return getExchange(result, actor);
}
export async function rerollExchange(
  id: string,
  revision: number,
  actor: RaffleActor,
) {
  const draw = await findDraw(getPrisma(), id, actor);
  if (draw.eventId)
    return generateExchange(draw.eventId, revision, actor.name, actor);
  const input = manualDrawSchema.parse({
    name: draw.eventName,
    event_date: draw.eventDate ? dateOnly(draw.eventDate) : null,
    rules: draw.exchangeRules,
    participants: draw.manualParticipants,
  });
  return generateManualDraw(input, actor, id, revision);
}
export async function listManualDraws(actor: RaffleActor) {
  const rows = await getPrisma().exchangeDraw.findMany({
    where: {
      eventId: null,
      organizerId: actor.kind === "organizer" ? actor.id : null,
    },
    include: { _count: { select: { assignments: true } } },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
  return rows.map((d) => ({
    id: d.id,
    name: d.eventName,
    revision: d.revision,
    locked_at: d.lockedAt?.toISOString() ?? null,
    updated_at: d.updatedAt.toISOString(),
    participants: d._count.assignments,
  }));
}

export async function exchangeShareCard(
  id: string,
  assignmentId: string,
  actor: RaffleActor,
) {
  const db = getPrisma(),
    draw = await findDraw(db, id, actor);
  if (!draw.lockedAt)
    throw conflict(
      "Confirma el resultado antes de generar tarjetas o copiar mensajes.",
    );
  const assignment = draw.assignments.find((a) => a.id === assignmentId);
  if (!assignment) throw notFound("Asignación no encontrada.");
  const event = draw.eventId
    ? await db.event.findUnique({
        where: { id: draw.eventId },
        select: { slug: true },
      })
    : null;
  return serializeExchangeCard(draw, assignment, event?.slug ?? null);
}
