# Go-live readiness

Branch: `feat/production-launch-complete` (not merged to `main`).

## Verified on 18 December 2026

- Lint: clean
- Typecheck: clean
- Unit tests: 64 passed
- PostgreSQL integration: 38 passed, including a 50-way reception/Treatwell race (exactly one booking, losing Treatwell requests queued), buffer overlap, waitlist hold, chained-visit rollback, no-show counter, a repeated Salonized import with no duplicate visits, five-visit Treue-Bonus accrual, and a two-chair capacity cap
- Production seed: `SALONFLOW_ENV=production node scripts/seed.mjs` exits 1 and does not create fictional users
- Browser suite: 31 Playwright tests passed

## Commands

- `npm run auth:provision-owner -- --email owner@example.com --name "Inhaberin" --password "..."`
- `npm run import:salonized -- file.csv` (dry-run) and `-- --execute` (books through the scheduling engine)
- `npm run db:backup`
- `npm run db:restore-drill -- backups/file.dump`
- `npm run prod:preflight`

Live email and WhatsApp stay off unless `ENABLE_LIVE_NOTIFICATIONS=true`.

## Human cutover

1. Attach an EU `DATABASE_URL` and a long `SESSION_SECRET`.
2. Run migrations. Do not run the demo seed.
3. Provision the real owner. Invite staff from the salon.
4. Import the Salonized CSV in dry-run, then execute.
5. Forward Treatwell mail only after `TREATWELL_WEBHOOK_SECRET` is set. Until then, reception uses **Treatwell eintragen**.
6. Run a restore drill and `npm run prod:preflight`.
7. Owner approval is still required before merging to `main` or promoting production.

## Still outside this cut

Card payments, invoices, inventory, and payroll are out of scope. A full iPad 15-second scripted benchmark and a mailbox-to-webhook Treatwell pipe are not automated here. The conflict queue, parser, and reception entry are.
