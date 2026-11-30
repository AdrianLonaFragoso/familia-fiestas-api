import { raffleParticipantSchema } from "../schemas/raffles.js";
import { unprocessable } from "../lib/http-error.js";
/** CSV con comillas escapadas, tabuladores de hojas de cálculo y encabezado opcional. */
export function importRaffleParticipants(text: string) {
  const separator = text.includes("\t")
    ? "\t"
    : text.split(/\r?\n/)[0]?.includes(";")
      ? ";"
      : ",";
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  function finish() {
    row.push(cell.trim());
    cell = "";
    if (row.some(Boolean)) rows.push(row);
    row = [];
    if (rows.length > 51) throw unprocessable("El máximo es 50 participantes.");
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === separator && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      finish();
    } else cell += c;
  }
  if (quoted)
    throw unprocessable("Hay comillas sin cerrar en el texto pegado.");
  finish();
  let offset = 0;
  if (
    rows[0] &&
    /^(nombre|name|full_name)$/i.test(rows[0][0] ?? "") &&
    /^(correo|email)$/i.test(rows[0][1] ?? "")
  ) {
    rows.shift();
    offset = 1;
  }
  if (rows.length > 50) throw unprocessable("El máximo es 50 participantes.");
  const participants: {
      full_name: string;
      email: string;
      gift_suggestions: string;
    }[] = [],
    issues: { line: number; message: string }[] = [],
    emails = new Set<string>();
  rows.forEach((fields, i) => {
    const line = i + offset + 1;
    if (fields.length < 2 || fields.length > 3) {
      issues.push({
        line,
        message:
          "Usa nombre, correo y regalos opcionales; encierra las comas del regalo entre comillas.",
      });
      return;
    }
    const parsed = raffleParticipantSchema.safeParse({
      full_name: fields[0],
      email: fields[1],
      gift_suggestions: fields[2] ?? "",
    });
    if (!parsed.success) {
      issues.push({
        line,
        message: "Revisa el nombre, el correo y la longitud de los regalos.",
      });
      return;
    }
    if (emails.has(parsed.data.email)) {
      issues.push({ line, message: "El correo está repetido." });
      return;
    }
    emails.add(parsed.data.email);
    participants.push(parsed.data);
  });
  if (!rows.length)
    issues.push({ line: 1, message: "No encontramos participantes." });
  return { participants: issues.length ? [] : participants, issues };
}
