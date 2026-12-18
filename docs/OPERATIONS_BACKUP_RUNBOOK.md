# Backup and restore

**RPO:** 24 hours when `npm run db:backup` runs daily. **RTO:** 2 hours for a single-salon restore onto a replacement EU Postgres instance.

1. Confirm `DATABASE_URL` points at the EU database and `BACKUP_DIR` is on durable storage.
2. `npm run db:backup` writes a PostgreSQL custom-format dump and a SHA-256 sidecar. The directory keeps the newest 14 dumps.
3. `npm run db:restore-drill -- path/to/file.dump` restores into a scratch database, checks salon and appointment counts plus the overlap constraint, writes `docs/reports/RESTORE_DRILL_REPORT.md`, and drops the scratch database.
4. For a real recovery, create an empty database, run `pg_restore --dbname "$NEW_URL" --no-owner file.dump`, then `npm run prod:preflight`.
5. Do not load `npm run db:prepare` against production. Synthetic seed exits when `SALONFLOW_ENV=production`.

# Sicherung und Wiederherstellung

Die Sicherung ist ein `pg_dump` im Custom-Format. Die Übung stellt sie in eine Wegwerf-Datenbank zurück und prüft, dass sich aktive Belegungen nicht überschneiden. Ein echter Ausfall braucht eine neue EU-Datenbank, `pg_restore`, und danach `npm run prod:preflight`.
