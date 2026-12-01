import { z } from "zod";
import { uuidSchema } from "./common.js";
const email = z.string().trim().toLowerCase().email().max(160);
const name = z.string().trim().min(1).max(120);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(value + "T12:00:00Z");
    return (
      !Number.isNaN(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  }, "La fecha no es válida.");
export const raffleParticipantSchema = z
  .object({
    id: uuidSchema.optional(),
    full_name: name,
    email,
    gift_suggestions: z.string().trim().max(500).default(""),
  })
  .strict();
export const manualDrawSchema = z
  .object({
    name,
    event_date: date.nullable().default(null),
    rules: z.string().trim().max(4000).nullable().default(null),
    participants: z
      .array(raffleParticipantSchema)
      .min(2, "Agrega al menos dos participantes.")
      .max(50, "El máximo es 50 participantes."),
  })
  .strict()
  .superRefine((value, ctx) => {
    const emails = new Set<string>(),
      ids = new Set<string>();
    value.participants.forEach((p, i) => {
      if (emails.has(p.email))
        ctx.addIssue({
          code: "custom",
          path: ["participants", i, "email"],
          message: "Este correo está repetido.",
        });
      emails.add(p.email);
      if (p.id && ids.has(p.id))
        ctx.addIssue({
          code: "custom",
          path: ["participants", i, "id"],
          message: "Participante repetido.",
        });
      if (p.id) ids.add(p.id);
    });
  });
export const editManualSchema = z
  .object({ revision: z.number().int().positive(), data: manualDrawSchema })
  .strict();
export const requestAccessSchema = z.object({ name, email }).strict();
export const verifyAccessSchema = z
  .object({ challenge_id: uuidSchema, code: z.string().regex(/^\d{6}$/) })
  .strict();
export const recoverAccessSchema = z.object({ email }).strict();
export const redeemAccessSchema = z
  .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
export const importParticipantsSchema = z
  .object({ text: z.string().trim().min(1).max(100000) })
  .strict();
export const testMailSchema = z
  .object({
    request_id: uuidSchema,
    full_name: name,
    email,
    recipient_name: name,
    gift_suggestions: z.string().trim().max(500).default(""),
    name: name.default("Mi intercambio"),
    event_date: date.nullable().default(null),
    rules: z.string().trim().max(4000).nullable().default(null),
  })
  .strict();
export const publicMailActionSchema = z
  .object({
    action: z.enum(["retry", "mark-sent"]),
    request_id: uuidSchema.optional(),
  })
  .strict();
export type ManualDrawInput = z.infer<typeof manualDrawSchema>;
export type TestMailInput = z.infer<typeof testMailSchema>;

export const resendMailSchema = z
  .object({
    request_id: uuidSchema,
    email,
    update_profile: z.boolean().default(false),
    checked_previous_delivery: z.boolean().default(false),
  })
  .strict();
export type ResendMailInput = z.infer<typeof resendMailSchema>;
