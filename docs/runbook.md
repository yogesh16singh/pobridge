# Operational runbook

## Investigate a failed purchase order

1. Search the purchase order by external id.
2. Read the status, current revision, and processing timeline.
3. Open the raw marketplace payload and the OMS order side by side.
4. Filter exceptions for that order. Compare expected and actual values.
5. Search the audit log by the purchase order id or the correlation id on the timeline.
6. If the attempt is `UNKNOWN_OUTCOME`, look up the OMS order by `blinkit:{brandId}:{externalPoId}` before retrying. A matching order should be linked. A different payload needs a person.

Statuses that need a person: `NEEDS_APPROVAL`, `MANUAL_REVIEW`, `UNKNOWN_OUTCOME`, and `REJECTED`.

## Retry safely

Retry is allowed for an operator on the same brand. It moves the order back to discovery processing for the current revision and enqueues validation. It does not invent a new idempotency key for the same operation and revision, so a repeated create does not open a second OMS order.

Do not retry while the integration is paused if the goal is an immediate write. The worker will hold the job.

Do not edit the OMS by hand to "finish" an unknown outcome until the lookup result is compared with the expected payload.

## Approve a change

Approvals are bound to the operation, the payload hash, and the source revision.

1. Sign in as an approver.
2. Read the reason, revision, and hash.
3. Approve only if that exact change is intended.
4. If the marketplace sends a newer revision first, the old approval becomes `INVALIDATED`. Decide the new request instead.

Operators receive HTTP 403 if they try to decide.

## Pause an integration

1. Open Integrations.
2. Set the marketplace or OMS connection to `PAUSED` and save.
3. Confirm the badge before leaving the page.

Paused is checked again immediately before the remote write. Jobs that were already queued do not get an exemption. Shadow mode is the setting to use when you still want decisions recorded and no writes.

## Recover from downtime

**API or worker process down.** Purchase orders, revisions, attempts, and outbox rows remain in PostgreSQL. Start the worker. It requeues unpublished outbox events and looks up attempts that were in flight when the process stopped.

**Redis down.** The outbox still has the work. When Redis returns, outbox dispatch republishes pending events and replays published events that were never marked processed. Queue job ids are not the recovery mechanism.

**Simulator or OMS timeout after it committed.** The attempt becomes `UNKNOWN_OUTCOME`. The worker looks the order up by external reference. A verified match is linked. Otherwise the order waits for an operator.

**Partial marketplace scan.** The sync or reconciliation run is `INCOMPLETE`. The checkpoint does not move, and reconciliation does not enqueue repairs. Run the scan again when the source is healthy.

**Expired credentials.** The integration health becomes unavailable and the failed page does not advance the checkpoint. Replace the token, confirm health, then sync.

**Wrong brand.** There is nothing to undo on the other brand. The API does not return another tenant's purchase orders.

## Useful checks

- `GET /health/ready` on the API. It checks PostgreSQL and Redis.
- `GET /metrics` for discovered orders, syncs, failures, latency, queue depth, reconciliation discrepancies, and external call failures.
- Worker logs include `correlationId`, and processing logs include the attempt and brand. Tokens and passwords are redacted.
