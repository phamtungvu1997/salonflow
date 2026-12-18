export type PassSerialRow = {
  serialNumber: string;
  version: number;
};

export function serialsUpdatedSince(rows: PassSerialRow[], since: string | null): {
  status: 200 | 204;
  lastUpdated?: string;
  serialNumbers?: string[];
} {
  const tag = since && /^\d+$/.test(since) ? Number(since) : null;
  const changed = tag == null ? rows : rows.filter((row) => row.version > tag);
  if (changed.length === 0) return { status: 204 };
  const lastUpdated = String(Math.max(...changed.map((row) => row.version)));
  return {
    status: 200,
    lastUpdated,
    serialNumbers: changed.map((row) => row.serialNumber),
  };
}
