import { formatEuroCents } from "@/lib/loyalty-format";
import { STUDIO_ESTIMATE_LABEL } from "@/shared/mobile-contracts";

export function priceQuote(cents: number) {
  return {
    priceCents: cents,
    priceLabel: formatEuroCents(cents),
    estimateLabel: STUDIO_ESTIMATE_LABEL,
  };
}

export function cutoffBlocks(start: Date, now: Date, hours: number): boolean {
  return start.getTime() - now.getTime() < hours * 3_600_000;
}

export function cutoffMessage(hours: number): string {
  return `Änderungen sind nur bis ${hours} Stunden vor dem Termin möglich. Bitte rufen Sie das Studio an.`;
}

export function dayPart(minute: number): "Vormittag" | "Nachmittag" | "Abend" {
  if (minute < 12 * 60) return "Vormittag";
  if (minute < 17 * 60) return "Nachmittag";
  return "Abend";
}

export function berlinClock(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === "hour")?.value ?? "00";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  return `${hour}:${minute}`;
}

export function berlinLabel(date: Date): string {
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}
