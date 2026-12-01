# Laundry patterns

## PATTERN-016 · Rebuild the live queue view from committed state
- **Status:** candidate
- **How:** Publish the resident's current position and offer from PostgreSQL over
  a bounded authenticated SSE stream. On reconnect, read fresh state. Advance and
  expire offers on the server under the equipment lock, independently of connected
  browsers and Web Push.
- **Example:** backend/src/modules/laundry/live-queue.routes.js;
  backend/src/modules/laundry/live-queue.js.

## PATTERN-017 · Serialize booking sanctions on the resident account
- **Status:** candidate
- **How:** Lock the resident account when adding or correcting a strike and
  when checking whether a new booking is allowed. If the transaction also
  needs the equipment lock, take that lock first. If it needs multiple
  resident locks, take them in account ID order.
- **Example:** backend/src/modules/laundry/reservation-attendance.js;
  backend/src/modules/laundry/live-queue.js.

## PATTERN-018 · Retry reminder email only after an explicit temporary rejection
- **Status:** candidate
- **How:** Persist a single delivery per notice. Give the worker an expiring
  lease and check that it still owns the lease when marking SMTP as started.
  A lease that expires before that mark is available to another worker.
  Once marked, requeue an explicit temporary rejection while the notice is
  still useful. An unknown SMTP result leaves the send closed.
- **Example:** backend/src/modules/notifications/notification-email.js.

## PATTERN-020 · Evaluate rolling usage quotas at interval boundaries
- **Status:** candidate
- **How:** Sum the intersection of each usage interval with each affected
  window. Check windows whose left edge meets a usage start or whose right
  edge meets a usage end, plus the boundaries of the affected range. Between
  these points the sum cannot reach a higher value than at an endpoint.
- **Example:** backend/src/modules/laundry/reservation-limits.js;
  backend/test-integration/reservations.integration.js.

## PATTERN-022 · Select notification channels from one subscription snapshot
- **Status:** candidate
- **How:** Create notices, per-subscription push jobs and fallback email jobs
  in one SQL statement. Use the same subscriptions to decide both branches.
  When the provider rejects the last stored subscription, move relevant
  pending deliveries to email in the same transaction that removes it.
  Keep one email job per notice.
- **Example:** backend/src/modules/notifications/notification-delivery.js.
