import type { Prisma } from "../generated/prisma/client.js";
import { dateOnly, formatDateLong } from "../lib/dates.js";
import { exchangeEmail, giftLinksHtml } from "../lib/exchange-email.js";
import { exchangeMailConfigured } from "../services/exchange-mailer.js";
import { getEnv } from "../config/env.js";
type Draw = Prisma.ExchangeDrawGetPayload<{ include: { assignments: true } }>;
export function drawEmail(
  draw: Prisma.ExchangeDrawGetPayload<{}>,
  assignment: Draw["assignments"][number],
) {
  const rules = draw.eventId
    ? draw.exchangeRules
        ?.replaceAll(
          "Adrián organizará el sorteo digital y enviará las asignaciones una vez reunidas las confirmaciones.",
          "",
        )
        .replaceAll("El módulo de sorteo está en construcción.", "")
        .trim() || null
    : draw.exchangeRules;
  return exchangeEmail({
    giverName: assignment.giverName,
    recipientName: assignment.recipientName,
    giftSuggestions: assignment.giftSuggestions,
    eventName: draw.eventName,
    dateLabel: draw.eventDate
      ? formatDateLong(dateOnly(draw.eventDate))
      : "Fecha por definir",
    rules,
    profileUrl:
      draw.eventId && assignment.giverId
        ? `${getEnv().FRONTEND_URL}/profile/${assignment.giverId}`
        : null,
  });
}
export function view(
  draw: Draw,
  changes = {
    stale: false,
    can_refresh: false,
    refresh_issues: [] as string[],
  },
) {
  const counts = { pending: 0, sending: 0, sent: 0, failed: 0, uncertain: 0 };
  for (const a of draw.assignments) counts[a.status as keyof typeof counts]++;
  return {
    id: draw.id,
    event_id: draw.eventId,
    mode: draw.eventId ? "event" : "manual",
    event_date: draw.eventDate ? dateOnly(draw.eventDate) : null,
    rules: draw.exchangeRules,
    manual_participants: draw.eventId ? null : draw.manualParticipants,
    event_name: draw.eventName,
    date_label: draw.eventDate
      ? formatDateLong(dateOnly(draw.eventDate))
      : "Fecha por definir",
    revision: draw.revision,
    sorted_by: draw.sortedBy,
    updated_at: draw.updatedAt.toISOString(),
    locked_at: draw.lockedAt?.toISOString() ?? null,
    mail_started_at: draw.mailStartedAt?.toISOString() ?? null,
    ...changes,
    mail_configured: exchangeMailConfigured(),
    state: !draw.lockedAt
      ? "draft"
      : counts.sent === draw.assignments.length
        ? "completed"
        : draw.mailStartedAt
          ? "sending"
          : "confirmed",
    counts,
    assignments: draw.assignments.map((a) => ({
      id: a.id,
      giver_name: a.giverName,
      giver_email: a.giverEmail,
      delivery_email: a.deliveryEmail ?? a.giverEmail,
      recipient_name: a.recipientName,
      gift_suggestions: a.giftSuggestions,
      gift_html: giftLinksHtml(a.giftSuggestions),
      status: a.status,
      attempts: a.attempts,
      sent_at: a.sentAt?.toISOString() ?? null,
      last_error: a.lastError,
      preview: drawEmail(draw, a),
    })),
  };
}
