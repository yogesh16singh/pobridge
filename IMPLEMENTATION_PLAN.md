# POBridge implementation plan

POBridge is a modular monolith that discovers simulated Blinkit purchase orders, validates them, and synchronizes eligible orders into a mock OMS with human approval around financially sensitive actions. The Blinkit HTTP surface in this repository is a simulator for the hiring exercise. It is not an official Blinkit API.

## Architecture decisions

- **Monorepo:** pnpm workspaces. API, worker, and simulator are separate processes that share `packages/core`.
- **Business logic location:** domain policies and application services live in `packages/core`. Express handlers and BullMQ processors only parse input, call a service, and map errors.
- **Source of truth:** PostgreSQL. Redis and BullMQ are transport. Purchase orders, revisions, attempts, checkpoints, and the transactional outbox are durable rows.
- **Money:** integer paise only. Line totals must equal `quantity * unitPricePaise`. Header totals must equal the sum of lines plus tax.
- **Identity:** a purchase order is unique on `(integrationId, externalPoId)`. The OMS business reference is `blinkit:{brandId}:{externalPoId}` and is unique in both POBridge and the mock OMS.
- **Revisions:** marketplace payloads are stored as immutable rows. The same source revision with the same payload hash is a duplicate delivery. The same revision with a different hash is a conflict and is not applied. A lower revision than the newest stored revision is ignored as stale.
- **Checkpoint:** a discovery run records a watermark of `scanStartedAt - skew` only after every page succeeds. Incomplete scans do not move the watermark. A short skew window re-reads recent updates so late arrivals are picked up safely. Re-reads are idempotent.
- **Exactly-once:** stable BullMQ job ids reduce duplicate work. They are not the safety mechanism. Safety comes from conditional row claims, unique constraints, and OMS idempotency keys.
- **Network and transactions:** a database transaction never stays open across an HTTP call. Remote attempts are inserted before the call. Timeouts are treated as unknown outcomes and resolved by looking up the external reference.
- **Modes:** `SHADOW` records the decision and does not call OMS writes. `PAUSED` is checked again immediately before dispatch, including jobs that were already queued. `ACTIVE` allows writes.
- **Approvals:** bound to operation, payload hash, and source revision. A newer revision invalidates older approvals. The sync service re-checks the approval after it claims the row and before the HTTP call.
- **Reconciliation:** independent of the sync worker's own success flag. It compares marketplace records with OMS responses. Incomplete external scans are marked `INCOMPLETE` and do not enqueue repairs. Automatic repair is allowed only for missing orders, and it re-enters validation rather than writing to the OMS directly.
- **Amazon:** a read-only customer-order adapter exists as a separate contract. It is not registered in the procurement engine.
- **AI:** optional, read-only, and backed by a deterministic mock when no model key is configured. It cannot create orders, approve itself, change prices, or cancel POs.
- **Tenancy:** every query is scoped by the caller's brand membership. Cross-brand ids return 404.

## Milestone 0 — Walking skeleton

Acceptance: one simulated PO can be discovered, stored with its raw payload and revision, validated, enqueued through the outbox, created in the mock OMS under an idempotency key, and matched by reconciliation.

Depends on: workspace, Postgres, Redis, Prisma, simulator create/list/get, OMS create/find.

## Milestone 1 — Infrastructure and database

Workspace, TypeScript strict mode, ESLint, Docker Compose (Postgres, Redis, API, worker, simulator, web), environment schema, Prisma models, initial migration, check constraints for non-negative money and positive quantities, demo seed.

## Milestone 2 — Simulators

Blinkit list/get/create/amend/cancel/health. OMS master data, create, find by external reference, get, list, amend, cancel. Idempotency keys. Fault injection behind demo mode.

## Milestone 3 — Adapters and normalization

`MarketplaceAdapter` and `OmsAdapter` in contracts. Blinkit and mock OMS adapters validate responses with Zod. Amazon customer-order adapter stays outside the procurement registry.

## Milestone 4 — Discovery, validation, sync

State machine, policies, outbox dispatcher, BullMQ workers, approval binding, unknown-outcome recovery, stale in-flight recovery on worker startup.

## Milestone 5 — Reconciliation, API, dashboard

Query APIs, approval decisions, integration mode changes, Demo Lab actions that call the simulator and application, operations UI.

## Milestone 6 — Evaluations and operability

Twenty persisted-state scenarios, Prometheus metrics, health checks, GitHub Actions, README, onboarding guide, runbook. Evaluation numbers in the README come from a real `pnpm eval` run.

## Vertical slice order

1. Skeleton: one PO, end to end.
2. Idempotency, conflicts, stale revisions, faults, unknown outcome.
3. Amendments, cancellations, approvals.
4. Reconciliation repairs and the 40-PO path.
5. Dashboard and Demo Lab.
6. Evaluations, browser verification, documentation.

## Assumptions

- Official Blinkit procurement APIs are not used and are not claimed.
- Supported currency is INR.
- One marketplace integration and one OMS integration per demo brand.
- Discovery skew default is 30 seconds.
- Client HTTP timeout is shorter than simulator fault delays, so a timeout is observable.
- Demo authentication is email and password for seeded users, not enterprise SSO.
- Automatic repair applies only to missing OMS orders.
- Amendments and cancellations require approval for the demo brand. Creates at or below the brand threshold do not.
