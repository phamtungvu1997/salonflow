# Swarm execution tracker

Active branch: `feat/salonflow-final-rc` (created from HEAD `1060274` on `feat/salonflow-release-candidate`, carrying the uncommitted production-launch tree). Nothing was reset and nothing is merged to `main`.
Live outbound messages stay off unless `ENABLE_LIVE_NOTIFICATIONS=true`.

Schema migrations stay on this branch. Latest forward migration on disk: `0018_stamp_claims_pin.sql` (after `0017_loyalty_capacity.sql`). `resource_unit_allocations` is not a table; chair capacity stays on `capacity_slot`. The guardrail list still names it so a later direct write fails closed.

## Release candidate phases

- [x] Phase 0 guardrails and qa-doctor exit 0 (`node scripts/ci-guardrails.mjs`, `node scripts/qa-doctor.mjs`)
- [x] Phase 1 unit and PostgreSQL tests. No new migration: Quick-PIN, formula, technician preference, Bundesland (`holiday_region`), daily stamp claims, and `capacity_slot` were already present. PIN lock now expires at `pin_locked_until`. Unit 69 exit 0. PostgreSQL 40 exit 0.
- [ ] Phase 2 setup, PIN switch, production salon menu
- [ ] Phase 3 Salonized and Treatwell fixtures plus owner CSV upload
- [ ] Phase 4–5 missing desk controls
- [ ] Phase 6 adversarial fixes
- [ ] Phase 7 lint, typecheck, unit, integration, e2e, build, restore drill, preflight

## Wave 0 — baseline

- [x] Clean tree, fast-forward `feat/ai-booking-simulator`, branch `feat/production-launch-complete`
- [x] Lint clean, typecheck clean, 62 unit tests, 29 PostgreSQL tests, 31 browser tests
- [x] Architecture header updated for the implemented desk
- [x] This tracker

## Wave 1 — auth, RBAC, backups

- [x] scrypt passwords, production refusal of synthetic seed, owner provisioning CLI
- [x] `audit_logs`, `/api/health/live`, `/api/health/ready`
- [x] Backup, restore-drill scripts, runbook
- [~] Invite, reset, and “Alle Sitzungen beenden” screens are not a separate UI yet. Session rows can be deleted by user id; passwords are scrypt.

## Wave 2 — Salonized import and Treatwell

- [x] Dry-run parser and idempotent execute through `createAppointment`
- [x] Treatwell parser, inbound route, conflict queue, reception banner and `T` shortcut
- [~] No live mailbox poller. Webhook is ready when `TREATWELL_WEBHOOK_SECRET` is set.

## Wave 3 — reception speed

- [x] Cleanup buffer in the scheduling engine, chained visits, no-show counter, utilization line, cross-salon name, 5-second undo
- [~] “Wie beim letzten Mal” and a dedicated Laufkundschaft button are not separate controls yet. Walk-in booking is accepted by the engine via `walkInName`.

## Wave 4 — public desk, waitlist, outbox, insights

- [x] Online no-show guard, stronger gap filter when the salon enables it, waitlist matches on cancel, notification outbox defaults to simulated
- [x] Insights show online, Treatwell, walk-in, and no-show counts from PostgreSQL
- [~] Customer self-manage `.ics` link is not a separate page yet

## Wave 6 — visit stamps and chair capacity

- [x] Migration `0017_loyalty_capacity.sql`: stamp card, ledger, informational 5,00 € reward, capacity slot, technician preference, duration override, Bundesland preset
- [x] Stamps, attach, redeem, reverse, and paper migration run inside the booking transaction
- [x] Reception drawer, calendar badge, Tagesblatt, public confirmation, and `/karte/[token]`
- [x] Playwright: `e2e/loyalty-stamp.spec.ts` and `e2e/day-sheet.spec.ts` (2 passed). The full browser suite was not re-run.

## Wave 5 — proof

- [x] New PostgreSQL and unit tests, production seed refusal
- [x] `docs/GO_LIVE_READINESS.md`
- [ ] `npm run db:restore-drill` still needs a dump path on the machine that will own backups

## Blueprint loyalty and chair locks

- [x] One stamp ledger (`loyalty_cards`, `loyalty_rewards`, append-only `loyalty_ledger`) wired through `src/server/booking.ts` and `src/server/loyalty.ts`. No second points ledger.
- [x] 5 Berlin visit days unlock a 5,00 € informational Treue-Bonus. Group bookings do not consume it. Cancel returns an attached bonus to AVAILABLE.
- [x] Paper transfer +1..+4, public pass `/karte/[token]`, calendar and Tagesblatt show the bonus as a till hint.
- [x] Shared chair capacity uses `capacity_slot` on the existing GiST exclusion. Pediküre resources default to 2 chairs.
- [ ] A scripted 15-second iPad Playwright pass for the full stamp-and-refill story is not in this run.
- [ ] `npm run db:restore-drill` still needs a dump path on the machine that will own backups.

## Counts

Unit 64. PostgreSQL 38. Browser 31 from the earlier desk pass.

## Commands

```bash
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run test:e2e
npm run auth:provision-owner
npm run import:salonized
npm run db:backup
npm run db:restore-drill
npm run prod:preflight
```
