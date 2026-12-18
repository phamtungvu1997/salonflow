import { getSql } from "@/server/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sql = getSql();
    await sql`SELECT 1`;
    const migrations = await sql<{ filename: string }[]>`
      SELECT filename FROM schema_migrations
      WHERE filename = '0016_production_launch.sql'
    `;
    const locks = await sql<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE wait_event_type = 'Lock'
    `;
    const ready = migrations.length > 0;
    return Response.json(
      {
        ok: ready,
        database: "up",
        migration: ready ? "0016_production_launch.sql" : "missing",
        lockWaits: locks[0]?.waiting ?? 0,
      },
      { status: ready ? 200 : 503 },
    );
  } catch {
    return Response.json({ ok: false, database: "down" }, { status: 503 });
  }
}
