import { z } from "zod";

export const STUDIO_ESTIMATE_LABEL = "Geschätzter Preis · Zahlung vor Ort im Studio";
export const GROUP_BONUS_NOTE = "Der 5 € Treue-Bonus bleibt für den nächsten Einzelbesuch.";
export const NO_SHOW_CALL_MESSAGE =
  "Bitte rufen Sie den Salon direkt an, um einen Termin zu vereinbaren.";
export const WALLET_SANDBOX_STATUS = "Wallet-Zertifikate im Sandbox-Modus";

const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeField = z.string().regex(/^\d{2}:\d{2}$/);
const keyField = z.string().trim().min(8).max(120);

export const otpRequestSchema = z.object({
  salonId: z.string().trim().min(1),
  phone: z.string().trim().min(8).max(24),
  displayName: z.string().trim().min(1).max(80).optional(),
});

export const otpVerifySchema = z.object({
  salonId: z.string().trim().min(1),
  phone: z.string().trim().min(8).max(24),
  code: z.string().regex(/^\d{6}$/),
});

export const bookSchema = z.object({
  salonId: z.string().trim().min(1),
  serviceId: z.string().trim().min(1),
  staffId: z.string().trim().min(1),
  date: dateField,
  start: timeField,
  addonIds: z.array(z.string().trim().min(1)).max(8).optional(),
  notes: z.string().trim().max(500).optional(),
  idempotencyKey: keyField,
});

export const groupGuestSchema = z.object({
  serviceId: z.string().trim().min(1),
  staffId: z.string().trim().min(1),
  date: dateField,
  start: timeField,
  displayName: z.string().trim().min(1).max(80).optional(),
});

export const groupSchema = z.object({
  salonId: z.string().trim().min(1),
  idempotencyKey: keyField,
  guests: z.array(groupGuestSchema).min(3).max(8),
});

export const chainSchema = z.object({
  salonId: z.string().trim().min(1),
  date: dateField,
  start: timeField,
  idempotencyKey: keyField,
  steps: z
    .array(
      z.object({
        staffId: z.string().trim().min(1),
        serviceId: z.string().trim().min(1),
        addonIds: z.array(z.string().trim().min(1)).max(8).optional(),
      }),
    )
    .min(2)
    .max(4),
});

export const cancelSchema = z.object({
  expectedVersion: z.number().int().positive(),
});

export const rescheduleSchema = z.object({
  expectedVersion: z.number().int().positive(),
  date: dateField,
  start: timeField,
  staffId: z.string().trim().min(1).optional(),
  serviceId: z.string().trim().min(1).optional(),
  idempotencyKey: keyField,
});

export const waitlistSchema = z.object({
  salonId: z.string().trim().min(1),
  serviceId: z.string().trim().min(1),
  staffId: z.string().trim().min(1).optional(),
  date: dateField,
  note: z.string().trim().max(300).optional(),
});

export const salonSwitchSchema = z.object({
  salonId: z.string().trim().min(1),
});

export const claimSchema = z.object({
  serviceId: z.string().trim().min(1),
  idempotencyKey: keyField,
});
