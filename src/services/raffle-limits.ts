import type { Prisma } from "../generated/prisma/client.js";
import { HttpError } from "../lib/http-error.js";
export function raffleDay(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
export async function consumeRaffleLimit(
  db: Prisma.TransactionClient,
  scope: string,
  hash: string,
  limit: number,
  window: string,
  units = 1,
) {
  if (units > limit)
    throw new HttpError(429, "raffle_limit", "Alcanzaste el límite diario.");
  const id = scope + ":" + hash + ":" + window;
  const expires = new Date(Date.now() + 3 * 86400000);
  const result = await db.$queryRawUnsafe<{ count: number }[]>(
    "INSERT INTO raffle_rate_buckets(id,count,expires_at) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET count=raffle_rate_buckets.count+$2 WHERE raffle_rate_buckets.count+$2<=$4 RETURNING count",
    id,
    units,
    expires,
    limit,
  );
  if (!result.length)
    throw new HttpError(
      429,
      "raffle_limit",
      scope === "access-minute"
        ? "Espera al siguiente minuto antes de solicitar otro código o enlace."
        : scope.startsWith("access-")
          ? "Alcanzaste el límite de solicitudes de acceso de hoy. Intenta mañana, hora de Ciudad de México."
          : "Alcanzaste las tres operaciones de hoy desde esta conexión. El límite se renueva a medianoche, hora de Ciudad de México.",
    );
  return result[0]!.count;
}
export async function limitVerification(
  db: Prisma.TransactionClient,
  ipHash: string,
  emailHash: string,
) {
  const day = raffleDay();
  await consumeRaffleLimit(db, "access-ip", ipHash, 6, day);
  await consumeRaffleLimit(db, "access-email", emailHash, 6, day);
  await consumeRaffleLimit(
    db,
    "access-minute",
    ipHash,
    1,
    String(Math.floor(Date.now() / 60000)),
  );
}

export async function chargeRaffleSend(
  db: Prisma.TransactionClient,
  actor: import("../lib/raffle-access.js").RaffleActor,
) {
  if (actor.kind === "superuser") return;
  await consumeRaffleLimit(db, "send", actor.ipHash, 3, raffleDay());
}
