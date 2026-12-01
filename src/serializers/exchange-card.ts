import type { Prisma } from "../generated/prisma/client.js";
import { dateOnly, formatDateLong } from "../lib/dates.js";
type Draw = Prisma.ExchangeDrawGetPayload<{ include: { assignments: true } }>;
const filePart = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 55) || "intercambio";
export function serializeExchangeCard(
  draw: Draw,
  assignment: Draw["assignments"][number],
  eventSlug: string | null,
) {
  const dateLabel = draw.eventDate
    ? formatDateLong(dateOnly(draw.eventDate))
    : null;
  const gifts =
    assignment.giftSuggestions.trim() ||
    "No indicó sugerencias. ¡Puedes sorprenderle con un detalle pensado con cariño!";
  const plainGifts = gifts.replace(
    /(?<![\w/:])www\.[^\s<>]+/gi,
    (url) => "https://" + url,
  );
  const message = [
    "🎁 *" + draw.eventName + "*",
    "",
    "¡Hola, " + assignment.giverName + "!",
    "Te tocó regalarle a *" + assignment.recipientName + "*.",
    "",
    "*Sus regalos sugeridos:*",
    plainGifts,
    ...(dateLabel ? ["", "📅 " + dateLabel] : []),
    "",
    "Guarda tu resultado. ¡Un regalo pensado con cariño hace la diferencia!",
  ].join("\n");
  return {
    draw_id: draw.id,
    assignment_id: assignment.id,
    revision: draw.revision,
    mode: draw.eventId ? "event" : "manual",
    event_slug: draw.eventId ? eventSlug : null,
    title: draw.eventName,
    date_label: dateLabel,
    giver_name: assignment.giverName,
    recipient_name: assignment.recipientName,
    gift_suggestions: gifts,
    message,
    filename:
      "intercambio-" +
      filePart(draw.eventName) +
      "-" +
      filePart(assignment.giverName) +
      "-r" +
      draw.revision +
      "-" +
      assignment.id.slice(0, 8) +
      ".png",
  };
}
