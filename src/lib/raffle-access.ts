import { createHash, createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { Request } from "express";
import { getEnv } from "../config/env.js";
import { notFound } from "./http-error.js";
export type RaffleActor =
  | { kind: "superuser"; name: string; ipHash: string }
  | {
      kind: "organizer";
      id: string;
      name: string;
      email: string;
      ipHash: string;
    };
export const rootRaffleActor: RaffleActor = {
  kind: "superuser",
  name: "Superusuario",
  ipHash: "",
};
export const credentialHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const privateHash = (value: string) =>
  createHmac("sha256", getEnv().ADMIN_API_KEY)
    .update("raffles:" + value)
    .digest("hex");
export function raffleIp(req: Request) {
  const forwarded =
    process.env["VERCEL"] === "1"
      ? (req.header("x-vercel-forwarded-for") ?? req.header("x-forwarded-for"))
      : undefined;
  let ip = (
    forwarded?.split(",")[0] ??
    req.socket.remoteAddress ??
    "unknown"
  ).trim();
  if (ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  if (isIP(ip) === 6) ip = new URL("http://[" + ip + "]").hostname;
  return privateHash(
    "ip:" + (isIP(ip.replace(/^\[|\]$/g, "")) ? ip : "unknown"),
  );
}
export function assertDrawAccess(
  draw: { eventId: string | null; organizerId: string | null },
  actor: RaffleActor,
) {
  if (actor.kind === "superuser") return;
  if (draw.eventId || draw.organizerId !== actor.id)
    throw notFound("Sorteo no encontrado.");
}
