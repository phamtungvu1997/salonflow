export type TreatwellNotice = {
  kind: "book" | "cancel" | "reschedule";
  externalRef: string | null;
  customerName: string | null;
  phone: string | null;
  serviceName: string | null;
  staffName: string | null;
  date: string | null;
  start: string | null;
  durationMinutes: number | null;
};

function field(text: string, labels: string[]): string | null {
  for (const label of labels) {
    const match = new RegExp(`${label}\\s*[:#]\\s*([^\\n<]+)`, "i").exec(text);
    if (match?.[1]) return match[1].replace(/<[^>]+>/g, "").trim();
  }
  return null;
}

function berlinDate(value: string | null): string | null {
  if (!value) return null;
  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(value);
  if (dotted) return `${dotted[3]}-${dotted[2].padStart(2, "0")}-${dotted[1].padStart(2, "0")}`;
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return iso?.[1] ?? null;
}

function clock(value: string | null): string | null {
  if (!value) return null;
  const match = /(\d{1,2})[:.](\d{2})/.exec(value);
  if (!match) return null;
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

export function parseTreatwellNotice(raw: string): TreatwellNotice {
  const text = raw.replace(/<[^>]+>/g, " ");
  const cancelled = /storniert|cancelled|cancelation|cancellation/i.test(text);
  const moved = /verschoben|rescheduled|umgebucht/i.test(text);
  const reference = field(text, ["Buchungsnummer", "Booking reference", "Reference", "Ref"]);
  const when = field(text, ["Datum", "Date", "Termin"]);
  const time = field(text, ["Uhrzeit", "Time", "Beginn"]);
  const duration = field(text, ["Dauer", "Duration"]);
  const durationMatch = duration ? /(\d+)/.exec(duration) : null;
  return {
    kind: cancelled ? "cancel" : moved ? "reschedule" : "book",
    externalRef: reference,
    customerName: field(text, ["Kunde", "Kundin", "Customer", "Name"]),
    phone: field(text, ["Telefon", "Phone", "Mobil"]),
    serviceName: field(text, ["Behandlung", "Treatment", "Leistung", "Service"]),
    staffName: field(text, ["Mitarbeiter", "Mitarbeiterin", "Therapist", "Stylist"]),
    date: berlinDate(when),
    start: clock(time),
    durationMinutes: durationMatch ? Number(durationMatch[1]) : null,
  };
}

export function parseIcs(raw: string): { uid: string | null; start: string | null; summary: string | null } {
  const uid = /UID:([^\r\n]+)/.exec(raw)?.[1]?.trim() ?? null;
  const summary = /SUMMARY:([^\r\n]+)/.exec(raw)?.[1]?.trim() ?? null;
  const stamp = /DTSTART(?:;[^:]+)?:(\d{8}T\d{6})/.exec(raw)?.[1] ?? null;
  const start = stamp
    ? `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}`
    : null;
  return { uid, start, summary };
}
