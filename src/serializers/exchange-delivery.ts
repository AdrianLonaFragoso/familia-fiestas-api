import type { ExchangeMailDelivery } from "../generated/prisma/client.js";
const statusLabels: Record<string, string> = {
  pending: "Pendiente de envío",
  sending: "Enviando",
  sent: "Aceptado por Gmail",
  failed: "No aceptado por Gmail",
  uncertain: "Por verificar en Gmail",
};
export function serializeDelivery(row: ExchangeMailDelivery) {
  return {
    id: row.id,
    attempt: row.attempt,
    kind: row.kind,
    kind_label:
      (
        {
          initial: "Envío inicial",
          retry: "Reintento",
          resend: "Reenvío",
          legacy: "Último registro anterior",
        } as Record<string, string>
      )[row.kind] ?? row.kind,
    email: row.email,
    status: row.status,
    status_label: statusLabels[row.status] ?? row.status,
    created_at: row.createdAt.toISOString(),
    created_at_label: new Intl.DateTimeFormat("es-MX", {
      timeZone: "America/Mexico_City",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(row.createdAt),
    completed_at: row.completedAt?.toISOString() ?? null,
    last_error: row.lastError,
    profile_updated: row.profileUpdated,
    previous_checked: row.previousChecked,
  };
}
