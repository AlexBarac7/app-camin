# Architecture — app-camin

<!-- graffino-agentic:begin v1 -->
> How this repo is built, generated from the code at backfill and kept current by
> whoever changes the structure. The code wins: when this page is wrong, fix it.
<!-- graffino-agentic:end -->

## Overview
Local technical foundation: React/Vite/Tailwind frontend, modular Express backend
and PostgreSQL using pg, coordinated by Docker Compose. The first product flow
activates resident accounts by invitation and gives signed-in residents a laundry inventory by room with per-equipment reservation calendars.

## Parts
| Part | Path | Responsibility | Talks to |
|---|---|---|---|
| Working rules | `AGENTS.md`, `CLAUDE.md` | Agent workflow | Knowledge ledger |
| Knowledge ledger | `docs/agents/` | Decisions, patterns, contracts, and questions | Working rules |
| Workflow skills | `.claude/skills/` | Planning and implementation instructions | Agent definitions |
| Agent definitions | `.claude/agents/` | Planner and builder roles | Workflow skills |
| Frontend | `frontend/` | Romanian welcome and resident screens, plus protected service status, reservation history and database views | REST API through Vite proxy |
| Backend | `backend/src/` | Configuration, database pool, health and auth modules, and authenticated laundry inventory, reservations, and administrative reads | PostgreSQL |
| Local runtime | `compose.yaml` | App and PostgreSQL with loopback ports, plus optional private object storage under the `photos` profile | Docker |

## Data flow
Browser :5173 → Vite /api proxy → backend :3000 → PostgreSQL db:5432.
Service status and readiness behavior is owned by [C-003](CONTRACTS.md#c-003--admin-service-status-and-internal-readiness). Compose checks readiness on backend loopback port 3001. This port is unpublished.
Admin and Administrator can inspect reservation history. Admin can also
inspect paginated equipment, reservation and migration data. The admin module
checks permission on every request and selects explicit columns from fixed queries.
Admin and Administrator also access [C-004](CONTRACTS.md#c-004--operator-statistics)
from the Statistics page. One PostgreSQL statement builds the laundry and
maintenance aggregates from Reservation and report records.

Migration 030 stores the weekly laundry schedule, cycle limits and dated
exceptions. The calendar, Live-queue and restoration use the same effective
window. A schedule edit shares equipment locks with booking and offer writes.
Changes to weekly hours, dated exceptions and quotas commit resident notices
and pending Web Push deliveries with the policy change.

Migration 031 extends the original end-reminder queue to push-eligible laundry
and announcement notices. Each notice selects Web Push or one email job using
the recipient's subscriptions at creation. Workers share the timing and
activity rules for offers and Reservation reminders. Access request email
continues through its dedicated queue.

Migration 013 adds access requests and their in-app notices. Request creation
and approval serialize per normalized email with account activation. The applicant
receives the activation URL by email, and PostgreSQL keeps its token hash.
Each authenticated request resolves the account role from the current user
record and local test configuration. Migration 014 tracks SMTP delivery on
the access request. The server commits the invitation hash before sending.
The approving request reports SMTP acceptance or the option to retry. A
retry invalidates the previous invitation and creates a new one.

The public access form can request an invitation replacement explicitly.
The backend checks the current state under the same email lock, queues at most
one request for Admin approval, and keeps the previous link while the request
is pending.

Migration 018 records access request rejection and the latest email delivery
attempt on the request. Admin approval and rejection serialize on the same email
lock. Rejection closes the request and revokes any previous invitation before
sending mail. A delivery retry only updates the rejection notice attempt.

Migration 015 stores the digest and expiry of the current password reset link
per account. The public request uses the invitation SMTP transport and returns
before delivery completes. Reset completion locks the account, consumes the
link, changes the password and deletes the account's sessions in one transaction.
Login locks the same row when creating a session and checks the verified hash
again before inserting it.

Migration 017 adds a per-account welcome marker. Invitation activation sets it
when creating the account. Login consumes the marker in the same transaction
that creates the session and returns the welcome flag to the sign-in form.
Accounts present before the migration and directly provisioned accounts start
with the marker cleared.

## State and storage
PostgreSQL 17 stores data in the named postgres_data volume, mounted at
/var/lib/postgresql/data. Explicit backend commands inspect and apply numbered PostgreSQL migrations. The resident access migration adds users, invitations, and sessions. The laundry inventory migration records the 30 pieces of equipment listed in [INTERVIEW.md](../../INTERVIEW.md).
Migration 005 links reservation blocks to equipment and resident accounts.
Creation locks the equipment row before checking overlaps. Cancellation records
a timestamp while keeping the reservation in history.

## Configuration
.env.example documents fixed local ports 5173/3000/5432 and demonstrative database
identifiers. Local .env is ignored. Passwords are supplied through the shell
environment and never written to configuration files. No credentials reach React.
Database connection/query limits and the total readiness deadline are 4 seconds.

## Build, deploy, runtime
See README.md for verified local commands. Compose uses development servers;
frontend npm run build produces static assets. Railway is a future target only.

## Boundaries
Email fallback covers the end-of-use reminder. Railway is a future deployment target.

Migration 006 adds the independent equipment permission, the reservation linked
to a pending inspection and the cancellation reason. Equipment changes lock
the same machine row as booking creation and commit cancellations with the
technical status. The resident calendar returns fault cancellations to their
owner. The equipment management page checks its dedicated permission.

Migration 008 adds resident notifications, restoration offers and Web Push
subscriptions and delivery jobs. Equipment changes create notices and offers
under the same row lock used by booking creation. The calendar includes active
offers without account information. The backend sends browser alerts after
commit. A service worker opens the authenticated notifications page.

Migration 011 adds laundry equipment reports and their links to notifications.
Reports use the existing equipment management permission for operators and
owner-only access for residents. Equipment changes and report transitions
serialize on the equipment row. The inventory shows the 48-hour repair
verification mark while its expiry is active. A new report or technical
condition change clears the mark while retaining confirmation in report history.

Migration 012 extends reports to rooms and shared spaces and stores category,
location, priority and a private photo reference. The backend re-encodes
uploaded images and reads them from S3-compatible storage after checking the
current account's permission. Compose runs SeaweedFS on the internal network
and keeps photo objects in the `report_photos` volume.

Migration 016 adds same-day Live-queue entries and offers, plus the actual and
original end of Reservations finished early. Queue transitions, booking writes
and equipment operations serialize on the equipment row. The server advances
queues without a connected browser. The calendar subscribes to authenticated
SSE snapshots and reloads when the underlying availability changes. Queue offers
use the existing notification inbox and Web Push delivery.


Migration 019 adds laundry attendance, a policy editable by operators, and a
strike and suspension history. The laundry worker handles reservation reminders,
start alerts and expirations even when a machine has no Live-queue entries.
Confirmation and expiration serialize on the machine row. Strike issuance,
corrections and booking eligibility serialize on the resident account. Reminder
and start notifications are unique per Reservation and kind.

Migration 020 adds operator strike notices to the inbox. Each new strike and
its recipient notices are committed together. The admin history accepts an
exact Reservation ID and applies the same role checks as the history list.

Migration 024 records the creation time of new Reservations. The laundry
worker schedules the end-of-use reminder from `use_ends_at` under the
equipment lock. The worker creates one inbox notice and its push jobs in
the same transaction. Pending push jobs expire when the usage interval ends.

Migration 025 gives an end-of-use notice one email job when the recipient has
zero registered push subscriptions. The job resolves the account address at
dispatch and claims the attempt before contacting SMTP. An explicit temporary
SMTP rejection can schedule another attempt before use ends.

Migration 026 stores Administrator announcements and private photo references.
Publication records the announcement, its recipient inbox entries and Web Push
jobs together. A per-author request ID makes submission retries idempotent.
The inbox records the resident's optional confirmation separately from its
existing read marker. Only the author can see the list of confirmations.

Migration 027 adds the email queue for access request notices. When a request
enters the approval queue, the same transaction writes the Admin inbox notice,
push jobs for subscribed devices and an email job for the Admin account.
The SMTP worker checks the current Admin role before sending.

Migration 028 adds the configurable daily Reservation limit and indexes
Reservations by resident and start. Calendar bookings, Live-queue claims and
restoration offers check the local day and equipment type under the existing
resident lock. Accepted restoration links group replacement Reservations with
their originals for the daily count. Admin and Administrator can change the
limit from the existing Reservation history page.

Migration 029 adds separate rolling usage quotas for washers and dryers. The
same resident lock protects the quota check for all three booking paths. The
check sums overlapping usage minutes in affected 168-hour windows, using the
updated usage end for early finishes and the cancellation time for interrupted
cycles. It skips pre-start cancellations and no-shows.

The authenticated equipment calendar includes the configured quota for the
equipment type. When a resident selects a start time, the calendar requests a
quota preview scoped to the current account. The backend generates valid
cycle ends from the existing booking rules and evaluates them in one query,
sharing the same rolling-window calculation with Reservation creation. The
preview is advisory. Booking still checks the quota inside its transaction.
Calendar refreshes after cancelling or finishing a Reservation also refresh
the preview when the resident selects a start time.
