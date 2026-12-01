# Architecture — app-camin

<!-- graffino-agentic:begin v1 -->
> How this repo works today. Keep this page aligned with the code. The ledger
> owns approved rules and contracts. The work log records the implementation history.
<!-- graffino-agentic:end -->

## Runtime

React, Vite and Tailwind render the Romanian interface. Express exposes the
REST API and authenticated Live-queue SSE streams. PostgreSQL holds accounts,
inventory, Reservations, schedules, reports, notifications and jobs.

```mermaid
flowchart LR
  Browser["Browser / installed web app"] --> Vite["Vite frontend"]
  Vite -->|/api proxy| Express["Express API and workers"]
  Express --> PostgreSQL
  Express -->|private photos| S3["S3-compatible storage"]
  Express -->|mail jobs| SMTP
  Express -->|push jobs| Push["Web Push providers"]
```

Docker Compose runs the development services. The Vite build produces static
assets. See [local development](../DEVELOPMENT.md) for configuration, migration
commands and test services. [D-047](DECISIONS.md#d-047--host-and-release-the-noncommercial-pilot-within-free-plans)
records the approved production design. Implementation and release verification
are tracked in [spec 0001](../specs/0001-vercel-deployment/index.md).

## Code map

| Area | Entry points | Responsibility |
| --- | --- | --- |
| Frontend | [`main.jsx`](../../frontend/src/main.jsx), [`App.jsx`](../../frontend/src/App.jsx), [`ResidentAccess.jsx`](../../frontend/src/ResidentAccess.jsx) | Access and portal routes, operator screens and the in-app guide |
| Backend | [`server.js`](../../backend/src/server.js), [`app.js`](../../backend/src/app.js) | Configuration, route composition and worker lifecycle |
| Accounts | [`modules/auth`](../../backend/src/modules/auth) | Access requests, invitations, password reset, sessions and roles |
| Laundry and maintenance | [`modules/laundry`](../../backend/src/modules/laundry) | Inventory, equipment state, booking, schedule resolution, Live-queue and reports |
| Operator tools | [`modules/admin`](../../backend/src/modules/admin) | History, settings, analytics and Admin-only operations |
| Notifications | [`modules/notifications`](../../backend/src/modules/notifications), [`push-worker.js`](../../frontend/public/push-worker.js) | Inbox, announcements, device subscriptions and delivery |
| Database | [`backend/migrations`](../../backend/migrations), [`db.js`](../../backend/src/db.js) | Versioned schema and PostgreSQL pool |

## Accounts and permissions

The API resolves each session and role from the database. Access request and
invitation changes serialize by normalized email. Invitation activation consumes
the token and creates the account in one transaction. Password reset and login
serialize on the account row. PostgreSQL stores password hashes and token digests.

Residents see their own reports and actions. Admin and Administrator operate
equipment, manage reports and settings, and open Reservation history and
statistics. Admin alone approves access requests, manages role grants, and opens
service status and database views. See the approved permissions in
[D-022](decisions/admin-data.md#d-022--send-approved-invitations-by-email-and-let-residents-choose-an-eight-character-password).

## Reservations and Live-queue

The [effective laundry schedule](CONTRACTS.md#c-005--laundry-schedule-and-dated-exceptions)
combines weekly hours, dated exceptions and cycle limits in `Europe/Bucharest`.
Calendar bookings, quota previews, Live-queue and restoration use that window.
Schedule edits take equipment locks in ID order to protect valid Reservations
and unexpired offers from concurrent changes.

Booking, equipment condition, queue offers and attendance transitions serialize
on the equipment row. The booking paths also lock the resident account before
checking daily limits, overlapping use by equipment type, suspensions and rolling
seven-day quotas. The calendar previews the quota and the booking transaction
enforces it. The worker advances queues, reminders and no-shows. Authenticated
SSE tells open calendars when to refresh.

## Reports, statistics and storage

Maintenance reports cover laundry equipment, rooms and shared spaces. Reports
and announcements can reference private objects in an S3-compatible store.
The backend re-encodes uploaded images and checks the account's permissions
before serving a photo. Compose provides SeaweedFS under the optional
`photos` profile.

[C-004](CONTRACTS.md#c-004--operator-statistics) defines the statistics endpoint.
PostgreSQL aggregates confirmed laundry use and resolved maintenance reports
for the selected dates. The named resident ranking is restricted to operators.

## Notifications and delivery

Writes create inbox notices and queue their deliveries in the same transaction.
For Push-eligible notices, the subscription snapshot determines the initial
choice of Web Push or email. A 404 or 410 from the last subscription moves
its pending, relevant notices to email. The email worker can reclaim a lease
that expires before it marks SMTP as started. Both workers check the timing
and state of offers and Reservation reminders. New access requests have a
dedicated Admin email queue. [D-049](decisions/laundry-decisions.md#d-049--recover-laundry-notification-delivery-after-push-rejection-and-worker-interruption).
Web Push links to an authenticated notice or calendar. Signing out detaches the
device from the account. Signing back in to that account can reuse the browser
subscription while permission is granted.

## Database and diagnostics

PostgreSQL 17 persists in the Compose `postgres_data` volume. The one-shot
`migrate` service runs after PostgreSQL is healthy and before the API starts.
The runner validates applied checksums and commits each migration with its
history entry. Admin setup is a separate command. See
[D-046](DECISIONS.md#d-046--apply-versioned-postgresql-migrations-at-local-compose-startup).

[C-003](CONTRACTS.md#c-003--admin-service-status-and-internal-readiness) defines the
Admin health and readiness endpoints and the four-second readiness deadline.
Compose checks the unpublished backend loopback listener on port `3001`.
