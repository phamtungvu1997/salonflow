import { timingSafeEqual } from "node:crypto";

import { BookingError } from "./time";

export function assertSetupOpen(userCount: number) {
  if (userCount > 0) {
    throw new BookingError(409, "setup_closed", "Ein Konto existiert bereits. Das Setup ist deaktiviert.");
  }
}

export function assertSetupToken(env: Record<string, string | undefined>, provided: string | null) {
  if (env.SALONFLOW_ENV !== "production") return;
  const expected = env.SETUP_BOOTSTRAP_TOKEN ?? "";
  if (expected.length < 16) {
    throw new BookingError(503, "setup", "SETUP_BOOTSTRAP_TOKEN fehlt für die Produktion.");
  }
  const left = Buffer.from(provided ?? "");
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new BookingError(401, "setup", "Setup-Token ist ungültig.");
  }
}

export function assertOwnerPassword(password: string) {
  if (password.length < 12 || password === "salonflow-dev" || password === "SalonFlow!2026") {
    throw new BookingError(422, "password", "Bitte ein eigenes Passwort mit mindestens 12 Zeichen.");
  }
}
