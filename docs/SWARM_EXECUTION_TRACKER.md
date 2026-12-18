# Swarm execution tracker

Active branch: `feat/salonflow-final-rc`.
`feat/salonflow-release-candidate` was created from `1060274` and still points there. The release-candidate commits were recorded on `feat/salonflow-final-rc` (`49e42ec` through `afacf6e`), which kept the production-launch work. Nothing is merged to `main`. Live outbound messages stay off unless `ENABLE_LIVE_NOTIFICATIONS=true`.

Schema migrations owned here. Latest forward migrations: `0017_loyalty_capacity.sql`, `0018_stamp_claims_pin.sql`.

Loyalty is a visit-stamp ledger. Five completed eligible Berlin days unlock an informational 5,00 € Treue-Bonus. It is not a payment, gift-card balance, or till.

## Wave 0 — baseline and constitution

- [x] Release work is on `feat/salonflow-final-rc`. `feat/salonflow-release-candidate` remains at `1060274`
- [x] Loyalty stamp rule added to `.cursor/rules/salonflow-architecture.mdc` (one constitution)
- [x] Guardrails allow `src/server/booking.ts` and `src/server/loyalty.ts`, and protect `loyalty_cards`, `loyalty_rewards`, `loyalty_ledger`, `loyalty_daily_stamp_claims`, `resource_unit_allocations`
- [x] `node scripts/ci-guardrails.mjs` exited 0: `ci-guardrails: passed`
- [x] `docs/MASTER_ARCHITECTURE.md` header names `feat/salonflow-final-rc`
- [~] The previous tracker’s “62 unit / 29 PostgreSQL / 31 browser” counts were stale. This file replaces them with the counts below.

## Wave 1 — schema and engine locks

- [x] `0017` chair capacity on `resource_allocations` (GiST plus `capacity_slot`), technician duration overrides, `DE-HH` / `DE-SH`, loyalty tables
- [x] `0018` daily stamp claim primary key `(salon_id, customer_id, berlin_visit_date)`, append-only `loyalty_ledger` trigger, iPad PIN columns, `effective_end_at`, public manage token, `(staff_id, salon_id)` uniqueness
- [x] Stamp, redeem, detach, re-anchor, and idempotent complete run inside the booking transaction. Salonized source does not stamp. Group discount does not stack with the reward.
- [x] Integration file `src/server/loyalty.integration.test.ts`: 8 tests passed, including 50-way race, capacity 2, and cross-salon lock
- [x] Full integration run: 40 passed

## Wave 2 — auth, health, runtime

- [x] scrypt passwords remain the only hasher. Four-digit PIN, five failures, then the full password. Failures and success are audited.
- [x] PIN login and setup routes, and a PIN form on `/anmelden`
- [~] Invite, reset, and “Alle Sitzungen beenden” are still not separate screens. `auth_tokens` and session delete exist.
- [x] `/api/health/live` and `/api/health/ready` already present
- [x] `Dockerfile`, `docker-compose.prod.yml`, `config/production-salons.json`
- [x] `vercel.json` already sets `regions: ["fra1"]`. No cron was added, because there is no cron handler to call.
- [~] `npm run prod:preflight` exited 1: `pg_dump binary`
- [~] `npm run db:backup` exited 1: `spawnSync pg_dump ENOENT`
- [~] `npm run db:restore-drill` exited 1: `pg_restore failed` / `spawnSync pg_restore ENOENT`. The embedded Windows bin directory has no `pg_dump.exe` or `pg_restore.exe`.

## Wave 3 — Salonized and Treatwell

- [x] Dry-run and execute go through `createAppointment`. Historical visit counts are stored without minting a reward.
- [x] Treatwell inbound, open conflicts, and `docs/TREATWELL_SOP.md` are on the branch
- [~] No live mailbox poller

## Wave 4 — reception desk

- [x] Laufkundschaft control, utilization line (separate from the appointment count), formula notes, sick-day rescue API, cross-salon label, offline cache of today/tomorrow cleared on logout
- [~] Browser proof is incomplete. The calendar spec failed on the old combined utilization text. The cancel button was outside the viewport; the dialog clamp is in the source and was not re-run.

## Wave 5 — stamps, public booking, outbox

- [x] Stamp card, paper transfer +1..+4, informational −5,00 € label, `/karte/[token]` QR generated locally, public `.ics` and self-cancel cutoff
- [x] Gap filter, holiday block, and online no-show guard already run through the booking engine. Outbox status stays `simulated` unless `ENABLE_LIVE_NOTIFICATIONS=true`.
- [~] Customer profile browser check expected 3 appointments for Klara and saw 4

## Wave 6–7 — proof

- [x] Guardrails, lint, typecheck, build
- [x] Unit 68. PostgreSQL integration 40. Production seed abort covered by a unit test.
- [~] Playwright finished: 22 passed, 9 failed, 1 flaky, 12.1 minutes. See `docs/GO_LIVE_READINESS.md`.
- [ ] Backup and restore drill. Blocked on missing `pg_dump` / `pg_restore` binaries, not marked passed.

## Counts from this session

Unit 68. PostgreSQL 40. Browser: 22 passed, 9 failed, 1 flaky.

## Commands

```bash
npm run check:guardrails
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run build
npm run test:e2e
npm run prod:preflight
npm run db:backup
npm run db:restore-drill
```
