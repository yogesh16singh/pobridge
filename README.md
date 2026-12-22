# POBridge

POBridge discovers purchase orders from a simulated Blinkit procurement feed, validates them, and synchronizes eligible orders into a mock order-management system. Routine entry is automatic. Amendments, cancellations, unknown products, and ambiguous outcomes stay with an operator or approver.

This repository is a portfolio submission for a Forward Deployed Engineer exercise. The Blinkit HTTP surface is a simulator written for this project. It is not an official Blinkit API, and Amazon customer orders are not treated as procurement purchase orders.

**Hosted demo:** <https://pobridge.vercel.app>. Sign in as `operator@northstar.demo` or `approver@northstar.demo` with password `demo-pass`, then open **Demo Lab**. The back end runs on Render's free plan and sleeps after 15 minutes without traffic, so the first request after a pause can take about a minute.

## Business problem

A direct-to-consumer brand sells on Blinkit and Amazon India. Each morning someone copies about 40 Blinkit purchase orders into the OMS and still misses about two orders a week. POBridge replaces that copy step with a recoverable pipeline:

1. Discover purchase orders with cursor pagination and a durable checkpoint.
2. Store the original payload and an immutable source revision.
3. Validate SKU mappings, warehouses, quantities, money, currency, and brand policy.
4. Create, amend, or cancel the OMS order with an idempotency key.
5. Reconcile the marketplace record against the OMS response.
6. Ask a person before financially sensitive or ambiguous changes.

Money is stored as integer paise. A purchase order is unique per integration and external id. The OMS business reference is `blinkit:{brandId}:{externalPoId}`.

## Architecture

```mermaid
flowchart LR
  Web["apps/web"] --> API["apps/api"]
  API --> Core["packages/core"]
  Worker["apps/worker"] --> Core
  Core --> Postgres[(PostgreSQL)]
  Core --> Redis[(Redis / BullMQ)]
  Worker --> Simulator["apps/simulator"]
  API --> Simulator
  Simulator --> Postgres
```

The API, worker, and simulator are separate processes. Business rules live in `packages/core`. Express routes and BullMQ processors only parse input, call a service, and map errors. PostgreSQL is the source of truth. Redis delivers work; it does not store purchase orders.

| Package | Responsibility |
| --- | --- |
| `apps/web` | Operations console |
| `apps/api` | HTTP API, health, metrics |
| `apps/worker` | Discovery, validation, sync, reconciliation, outbox |
| `apps/simulator` | Simulated Blinkit and mock OMS, including demo faults |
| `packages/core` | Policies, state machine, application services |
| `packages/contracts` | Normalized purchase orders, adapter interfaces, Zod schemas |
| `packages/integrations` | Blinkit, mock OMS, and a read-only Amazon customer-order example |
| `packages/queue` | BullMQ queues and jittered backoff |
| `packages/database` | Prisma schema, migrations, seed |
| `packages/observability` | Pino logs and Prometheus metrics |

## Local installation

Requirements: Node.js 22, pnpm 9, Docker.

```bash
pnpm install
cp .env.example .env
pnpm dev:infra
pnpm db:migrate
pnpm db:seed
pnpm dev
```

`pnpm dev` starts the simulator, API, worker, and web app. The console is at <http://localhost:5173>.

| Command | What it does |
| --- | --- |
| `pnpm install` | Install workspace dependencies |
| `pnpm dev` | Simulator, API, worker, and Vite |
| `pnpm db:migrate` | Apply Prisma migrations |
| `pnpm db:seed` | Seed Northstar, Southwind, mappings, and integrations |
| `pnpm test` | Unit tests |
| `pnpm test:integration` | API, simulator, Postgres, Redis, and workers |
| `pnpm test:e2e` | Browser walkthrough. Requires the stack from `pnpm dev` |
| `pnpm eval` | Twenty persisted-state scenarios and a report |
| `docker compose up --build` | Postgres, Redis, migrate, simulator, API, worker, and web |

Every variable is documented in [`.env.example`](.env.example). Host ports are `5434` for Postgres and `6381` for Redis so they do not collide with a local 5432 or 6379.

Demo sign-in, password `demo-pass`:

| Email | Role |
| --- | --- |
| `operator@northstar.demo` | Operator |
| `approver@northstar.demo` | Approver |
| `admin@northstar.demo` | Admin |
| `operator@southwind.demo` | Operator on a different brand |

## Demo

Open Demo Lab after signing in as the Northstar operator.

1. Seed 40 valid purchase orders. The button calls the API, which writes to the simulator and runs discovery.
2. Repeat the same batch. Discovery records duplicate deliveries and does not create extra OMS orders.
3. Simulate two missing orders. Reconciliation detects them and eligible repairs re-enter validation.
4. Generate an unknown SKU or an invalid quantity and inspect the exception.
5. Inject rate limiting or a timeout after the OMS commit, then seed again.
6. Amend or cancel a synchronized PO. The OMS does not change until an approver accepts that exact revision.
7. Trigger reconciliation, then reset demo data. Users, mappings, and integrations remain.

Shadow mode records the decision and does not call OMS writes. Paused mode is checked again immediately before a queued job is sent.

## Screenshots

These are captured from the running console by `pnpm test:e2e`.

![Sign in](docs/screenshots/login.png)

![Overview](docs/screenshots/overview.png)

![Purchase orders](docs/screenshots/purchase-orders.png)

![Purchase order detail](docs/screenshots/purchase-order.png)

![Exceptions](docs/screenshots/exceptions.png)

![Reconciliation](docs/screenshots/reconciliation.png)

![Integrations](docs/screenshots/integrations.png)

![Audit log](docs/screenshots/audit.png)

![Demo Lab](docs/screenshots/demo-lab.png)

## API contracts

Authenticated routes use `Authorization: Bearer <session>`. Session tokens are HMAC demo tokens, not enterprise SSO. Cross-brand ids return 404.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/login` | Email and password |
| `GET` | `/api/overview` | Discovered, synced, missing, exceptions, duration, activity |
| `GET` | `/api/purchase-orders` | Search, status, pagination |
| `GET` | `/api/purchase-orders/:id` | Revisions, raw payload, OMS order, timeline |
| `POST` | `/api/purchase-orders/:id/retry` | Send the current revision through validation again |
| `GET` | `/api/exceptions` | Open operational exceptions |
| `POST` | `/api/exceptions/:id/resolve-sku` | Operator mapping |
| `POST` | `/api/exceptions/:id/notes` | Operator note |
| `POST` | `/api/exceptions/:id/investigate` | Read-only suggestion |
| `POST` | `/api/approvals/:id/decision` | Approver decision bound to payload hash and revision |
| `POST` | `/api/reconciliation/trigger` | Compare marketplace and OMS |
| `POST` | `/api/integrations/:id/mode` | `SHADOW`, `ACTIVE`, or `PAUSED` |
| `POST` | `/api/integrations/:id/sync` | Manual discovery |
| `GET` | `/api/audit` | Append-only events |
| `POST` | `/api/demo/*` | Demo Lab. Refused when `DEMO_MODE` is off |
| `GET` | `/health/live`, `/health/ready` | Process and dependency health |
| `GET` | `/metrics` | Prometheus text |

The simulator, under `/blinkit` and `/oms`, supports list, get, create, amend, and cancel. OMS writes require `Idempotency-Key`. The same key and payload return the original result. The same key with a different payload returns HTTP 409. External references are unique. Admin fault routes exist only when demo faults are enabled. Faults cover 429 with `Retry-After`, 500, 503, timeout before commit, timeout after commit, expired authentication, an invalid body, and a failed later page.

Normalized purchase orders are marketplace-agnostic: external id, source revision, status, currency, warehouse, paise totals, and lines. A new connector implements `MarketplaceAdapter` and does not change the processing engine.

## Reliability

- Discovery advances its checkpoint only after every page succeeds. A 30 second skew re-reads recent updates. The same revision and payload is a duplicate. The same revision with a different hash is a conflict. An older revision is ignored.
- Outbox rows are written in the same transaction as the purchase order. Dispatch can be replayed after Redis loses a job. Job ids reduce duplicate work; they are not the safety guarantee.
- A database transaction is never held open across an HTTP call. The attempt row is inserted first.
- A timeout looks the order up by external reference. A matching order is linked. A missing order can be retried with the same idempotency key. A mismatched order becomes manual review.
- A crash after the remote commit leaves the attempt in flight. The next run looks the order up instead of creating another one.
- Reconciliation that cannot finish a scan is `INCOMPLETE` and does not repair. Automatic repair is only for a missing OMS order, and it goes back through validation and approval.
- Approvals store the operation, payload hash, and source revision. A newer revision invalidates them.
- Retries use exponential backoff with jitter. HTTP 429 waits for `Retry-After`. Exhausted sync retries are stored for manual recovery.
- Logs include correlation, attempt, and brand ids. API keys, passwords, and integration tokens are redacted.

## Evaluation results

`pnpm eval` runs the scenarios against PostgreSQL, Redis, the simulator, and BullMQ workers. The evaluation uses the database `pobridge_eval`, Redis database 5, and simulator port 4031. `pnpm test:integration` uses the database `pobridge_integration`, Redis database 4, and simulator port 4021. Both create their database when it is missing, so they leave the demo database and its queues unchanged. The evaluation writes `tests/evaluations/reports/latest.md` from the run. Do not treat a report as current unless that command produced it.

<!-- EVAL_RESULTS -->
Run on 2026-12-21 against PostgreSQL, Redis, the simulator, and the BullMQ workers. 20 passed, 0 failed, 27321 ms total.

| Scenario | Result | Duration |
| --- | --- | ---: |
| 01 Importing 40 valid POs | pass | 3148 ms |
| 02 Duplicate marketplace deliveries | pass | 816 ms |
| 03 Concurrent workers | pass | 780 ms |
| 04 Two missing OMS orders | pass | 3924 ms |
| 05 Unknown SKU | pass | 571 ms |
| 06 Invalid quantity | pass | 518 ms |
| 07 Rate limiting | pass | 1662 ms |
| 08 Temporary API failure | pass | 1820 ms |
| 09 Timeout after remote commit | pass | 2098 ms |
| 10 Worker restart after remote commit | pass | 1839 ms |
| 11 Redis interruption and outbox recovery | pass | 873 ms |
| 12 Amended PO | pass | 1327 ms |
| 13 Cancelled PO | pass | 1644 ms |
| 14 Quantity and price discrepancies | pass | 644 ms |
| 15 Partial pagination failure | pass | 2022 ms |
| 16 Expired integration authentication | pass | 215 ms |
| 17 Stale revisions | pass | 905 ms |
| 18 Outdated approvals | pass | 1342 ms |
| 19 Cross-brand access attempts | pass | 282 ms |
| 20 Incomplete reconciliation scans | pass | 891 ms |

The same table is written to `tests/evaluations/reports/latest.md`.
<!-- /EVAL_RESULTS -->

## Hosted deployment

| Part | Host | Configuration |
| --- | --- | --- |
| Dashboard | Vercel, <https://pobridge.vercel.app> | Static Vite build. `VITE_API_BASE_URL` is set at build time to the API URL. `apps/web/vercel.json` routes every path to the single-page app. |
| API, worker, simulator | Render web service `pobridge-api-yogesh` | `render.yaml` blueprint. Migrations and the idempotent seed run on each start. |
| PostgreSQL and Redis | Render free PostgreSQL and Key Value | Created by the same blueprint. Redis uses `noeviction`, which BullMQ requires. |

Render's free web service has no background workers and 512 MB of memory, so the hosted demo runs the simulator, API, and worker in one Node process through `deploy/all-in-one.ts`. They use about 230 MB together. Locally and in Docker Compose they remain three independent processes.

To redeploy the dashboard after a change:

```bash
VITE_API_BASE_URL=https://pobridge-api-yogesh.onrender.com pnpm --filter @pobridge/web build
cp apps/web/vercel.json apps/web/dist/ && cd apps/web/dist && npx vercel deploy --prod
```

The dashboard is deployed as prebuilt static files because Vercel treats the repository's `Dockerfile` as a container service. Render redeploys the back end automatically when `main` changes. The LLM key is entered as the `OPENAI_API_KEY` secret in the Render dashboard and is never committed.

## Assumptions and limitations

- Supported currency is INR. Line totals must equal quantity times unit price. Header totals must equal subtotal plus tax.
- Marketplace status `CLOSED` is stored and rejected with an unsupported-status exception. Open, confirmed, amended, and cancelled orders follow the normal validation rules.
- The demo brand has one Blinkit integration and one mock OMS integration. Automatic create is allowed at or below the brand threshold. Amendments and cancellations require approval.
- The Amazon adapter returns sample customer orders and is not registered for procurement sync.
- The exception investigator is a deterministic mock unless `AI_PROVIDER=openai` and `OPENAI_API_KEY` are set. It cannot create orders, approve itself, change prices, or cancel purchase orders. Marketplace text is treated as untrusted.
- Demo authentication is email and password. There is no enterprise SSO.
- Host processes and Docker containers share the demo database and reach the simulator through different host names. Requests to a stored simulator address on `localhost`, `127.0.0.1`, or `simulator` use `BLINKIT_BASE_URL` and `OMS_BASE_URL` from the process that sends the request.
- The hosted demo uses Render's free PostgreSQL, which Render deletes 30 days after creation unless the database is upgraded.
- Prometheus counters are kept in each process. Scrape the API on port 4000 and the worker on port 4002 to see the work performed by each process.
- Fault injection and Demo Lab routes are refused outside the demo environment.
- Official marketplace rate limits, payload shapes, and error codes are not claimed. Where production behavior is unknown, the simulator documents the behavior it actually implements.

Operator procedures are in [docs/onboarding.md](docs/onboarding.md) and [docs/runbook.md](docs/runbook.md).
