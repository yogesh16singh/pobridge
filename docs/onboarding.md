# Customer onboarding

This guide is for connecting a brand to POBridge in the demo environment. The marketplace endpoint is the project simulator, not a production Blinkit contract.

## 1. Prepare the brand

Create the brand with:

- an approval threshold in paise
- whether creates below that threshold may sync automatically
- whether amendments require approval
- whether cancellations require approval

Seeded example: Northstar Grocery auto-syncs creates at or below ₹50,000 and requires approval for amendments and cancellations.

Add users and a membership. Roles:

- **Operator** can retry, map SKUs, and write notes. Operators cannot approve.
- **Approver** can approve or reject a pending request.
- **Admin** can do both.

A user only sees data for brands they belong to. An id from another brand returns 404.

## 2. Connect the systems

Create two integrations:

| Kind | Provider | Mode at first connection |
| --- | --- | --- |
| Marketplace | `BLINKIT` | `SHADOW` |
| OMS | `MOCK_OMS` | `SHADOW` |

Store the base URL and bearer token on the integration row. POBridge does not log those tokens.

Map every marketplace SKU that should sync to an approved OMS product. Map every marketplace warehouse to an OMS warehouse. Unknown SKUs and missing warehouses stop in the exception queue.

Leave the Amazon customer-order example in shadow. It is not part of procurement sync.

## 3. Shadow, then active

1. Run a manual sync from Integrations.
2. Confirm discovery count, revisions, and raw payloads on the purchase order.
3. Confirm Shadow mode did not create OMS orders.
4. Resolve mapping exceptions.
5. Switch the marketplace and OMS integrations to `ACTIVE`.
6. Run sync again and confirm OMS references match `blinkit:{brandId}:{externalPoId}`.
7. Run reconciliation and confirm the run is `COMPLETE`.

Paused mode stops writes even when jobs were queued earlier. Use it during an incident before changing credentials.

## 4. Daily operation

The worker discovers on the configured interval. The checkpoint moves only after a full scan. Operators review exceptions and approvals each morning. A missed OMS order shows up as a reconciliation issue and, when policy allows, is repaired by the normal validation path.

## 5. What not to import

Do not point this build at a real marketplace. Do not reuse demo tokens outside the local environment. Change `JWT_SECRET` before any shared deployment.
