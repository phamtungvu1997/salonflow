import { BookingError } from "@/server/time";

export function toGermanE164(input: string): string {
  const compact = input.replace(/[^\d+]/g, "");
  let national = compact;
  if (national.startsWith("+")) national = national.slice(1);
  if (national.startsWith("00")) national = national.slice(2);
  if (national.startsWith("49")) national = national.slice(2);
  else if (national.startsWith("0")) national = national.slice(1);
  else {
    throw new BookingError(422, "phone", "Bitte eine deutsche Nummer im Format +49 angeben.");
  }
  if (!/^[1-9]\d{6,13}$/.test(national)) {
    throw new BookingError(422, "phone", "Bitte eine deutsche Nummer im Format +49 angeben.");
  }
  return `+49${national}`;
}

export function sameGermanPhone(stored: string, canonical: string): boolean {
  try {
    return toGermanE164(stored) === canonical;
  } catch (error) {
    return error instanceof BookingError ? false : false;
  }
}
