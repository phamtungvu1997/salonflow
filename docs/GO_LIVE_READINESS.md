# Go-live readiness

Branch: `feat/salonflow-final-rc` (not merged to `main`). `feat/salonflow-release-candidate` still points at `1060274` and does not contain these commits.

Checked on 18 December 2026 from this working tree. Nothing here is a production approval.

## Verified

- `node scripts/ci-guardrails.mjs` printed `ci-guardrails: passed` and `scheduling engine: src/server/booking.ts, src/server/loyalty.ts`
- Lint: clean
- Typecheck: clean
- `npm run build`: compiled, 64 static pages generated
- Unit tests: 68 passed (23 files)
- PostgreSQL integration: 40 passed (5 files), including a 50-way technician race (1 winner, 49 conflicts), chair capacity 2 (2 of 4 overlapping bookings), cross-salon overlap rejection, five-visit Treue-Bonus then redeem, duplicate complete, group booking that does not consume the reward, Salonized source that does not stamp, and an append-only ledger (`UPDATE loyalty_ledger` raises `loyalty_ledger is append-only`)
- Production seed: `SALONFLOW_ENV=production node scripts/seed.mjs` exits 1

## Not verified

- `npm run prod:preflight` exited 1 with `pg_dump binary`. After migration `0016` was applied to the local `salonflow` database, that was the only remaining preflight line.
- `npm run db:backup` exited 1. `findPgBin("pg_dump")` returns the bare name `pg_dump`, and `spawnSync` fails with `Error: spawnSync pg_dump ENOENT`.
- `npm run db:restore-drill` exited 1 with `Error: pg_restore failed` at `scripts/db-restore-drill.mjs:27`. `spawnSync pg_restore` is `ENOENT`. The embedded Windows package at `node_modules/@embedded-postgres/windows-x64/native/bin` contains `postgres.exe`, `pg_ctl.exe`, and `initdb.exe`. It does not contain `pg_dump.exe` or `pg_restore.exe`.
- Playwright (`npm run test:e2e`, `CI=true`, 32 tests) did not finish green. Failures seen in that run:
  - `e2e/reception-calendar.spec.ts` expected `3 Termine` and received `3 Termine` plus the utilization line. The count and utilization are now separate elements; that run was still on the previous server build.
  - `e2e/appointment-modal.spec.ts` could not click `appointment-cancel` because the dialog extended past the viewport. The dialog is now clamped to the viewport; that was also not re-run.
  - `e2e/video-customers-reconstruction.spec.ts` expected Klara's appointment count `3` and saw `4`.
  - `e2e/group-booking.spec.ts` hit `ERR_CONNECTION_REFUSED` on `http://127.0.0.1:3179/anmelden` after the dev server dropped.

## Commands

- `npm run auth:provision-owner`
- `npm run import:salonized -- file.csv` (dry-run) and `-- --execute`
- `npm run db:backup` (needs a real `pg_dump`)
- `npm run db:restore-drill -- backups/file.dump` (needs a real `pg_restore`)
- `npm run prod:preflight`

Live email and WhatsApp stay off unless `ENABLE_LIVE_NOTIFICATIONS=true`. The Treue-Bonus is an informational 5,00 € note for the physical till. SalonFlow does not take payment.

## Human cutover

1. Attach an EU `DATABASE_URL` and a long `SESSION_SECRET`.
2. Install PostgreSQL client tools that include `pg_dump` and `pg_restore`, then repeat the backup and restore drill.
3. Run migrations. Do not run the demo seed.
4. Provision the real owner. Set iPad PINs after the first password login.
5. Import the Salonized CSV in dry-run, then execute. Historical visits must not mint rewards.
6. Forward Treatwell mail only after `TREATWELL_WEBHOOK_SECRET` is set.
