import { escapeHtml } from "./exchange-email.js";
export function raffleAccessEmail(
  name: string,
  kind: "otp" | "recovery",
  value: string,
) {
  const title =
    kind === "otp"
      ? "Confirma tu correo para organizar tu intercambio"
      : "Recupera tus sorteos";
  const body =
    kind === "otp"
      ? '<p style="font-size:16px;line-height:25px;">Tu código de verificación es:</p><p style="font-size:32px;letter-spacing:6px;color:#530c83;font-weight:bold;">' +
        escapeHtml(value) +
        "</p><p>Es válido durante 10 minutos. No lo compartas.</p>"
      : '<p style="font-size:16px;line-height:25px;">Usa este enlace privado para regresar a tus sorteos. Es válido durante una hora y solo puede usarse una vez.</p><p><a href="' +
        escapeHtml(value) +
        '" style="color:#530c83;font-size:18px;font-weight:bold;">Abrir mis sorteos →</a></p><p style="word-break:break-all;font-size:12px;">' +
        escapeHtml(value) +
        "</p>";
  return {
    subject: title + " · Eventos LOVE",
    text:
      "Hola, " +
      name +
      ".\n" +
      title +
      "\n" +
      value +
      "\nSi no lo solicitaste, puedes ignorar este correo.",
    html:
      '<table role="presentation" width="100%" style="background:#f5f0e8;font-family:Arial,Helvetica,sans-serif;color:#241b18;" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" style="max-width:600px;background:white;" cellpadding="0" cellspacing="0"><tr><td style="background:#530c83;padding:24px;"><img src="https://familia-fiestas-2026.vercel.app/social/eventos-love-v1.png" alt="Eventos LOVE" width="220" style="display:block;width:220px;max-width:100%;height:auto;"></td></tr><tr><td style="padding:28px;"><h1 style="font-size:25px;color:#315540;">' +
      escapeHtml(title) +
      "</h1><p>¡Hola, " +
      escapeHtml(name) +
      "!</p>" +
      body +
      '<p style="font-size:13px;color:#655c56;margin-top:28px;">Si no lo solicitaste, puedes ignorar este correo.</p></td></tr></table></td></tr></table>',
  };
}
