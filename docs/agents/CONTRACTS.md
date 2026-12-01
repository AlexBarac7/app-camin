# Contracts — app-camin

<!-- graffino-agentic:begin v1 -->
> Promises across a boundary. **Provided:** this repo owns the contract; the text
> lives here only. **Consumed:** a link to the provider's entry plus the fields this
> repo relies on. **External:** what we rely on from a third-party service.
> Changing a provided contract is a PROPOSAL (AGENTS.md → The gate) and the plan
> lists the consumers' files too. Status: `approved` · `proposed` · `superseded-by`.
<!-- graffino-agentic:end -->

## Index
- C-001 · Technical health API · provided · _superseded-by C-002_
- C-002 · Authorized service status and internal readiness · provided · _superseded-by C-003_
- C-003 · Admin service status and internal readiness · provided
- C-004 · Operator statistics · provided
- C-005 · Laundry schedule and dated exceptions · provided
- C-006 · Configurable laundry timing and suspension threshold · provided
- C-007 · Application REST API · provided · _superseded-by C-008_

### [Application rest](contracts/application-rest.md)
- C-008 · Application REST API with staged production photo uploads · provided

## Provided

### C-001 · Technical health API
- **Status:** superseded-by C-002
- **Interface:** GET /api/health returns HTTP 200 with
  `{ "status": "ok", "message": "Backend is running." }` without consulting PostgreSQL.
  GET /api/ready executes SELECT 1 and returns HTTP 200 with
  `{ "status": "ok", "database": "connected", "message": "PostgreSQL connection successful." }`.
  On database failure it returns HTTP 503 with
  `{ "status": "error", "database": "unavailable", "message": "PostgreSQL is unavailable. Check the database service and configuration." }`.
  Readiness responses use Cache-Control: no-store. The complete database probe
  has a 4,000 ms deadline, plus normal event-loop and HTTP delivery overhead.
  Database errors and credentials are never included in responses.
- **Consumers:** frontend/src/App.jsx; backend/test/health.test.js; compose.yaml.
- **Evidence:** Owner approved health/ready behavior and the four-second timeout
  in the implementation plan on 2026-11-12. Exact JSON is the initial technical
  contract established by that implementation.

### C-002 · Authorized service status and internal readiness
- **Status:** superseded-by C-003
- **Interface:** GET /api/admin/access returns 204 for the authorized account.
  GET /api/health and GET /api/ready preserve the probe response bodies and
  status codes specified in C-001 after authorization. All three endpoints
  return 401 for missing or expired sessions, 403 for valid sessions without
  permission, and Cache-Control: no-store on all responses. If session or
  permission lookup fails, the backend returns a generic server error.
  Compose uses GET /ready on the backend container's loopback listener. This
  listener is enabled by Compose, is unpublished, and uses the same readiness
  probe (including the 4,000 ms deadline) without a session lookup.
- **Consumers:** frontend/src/App.jsx; backend/test/health.test.js; compose.yaml.
- **Evidence:** Owner requested implementation of the approved welcome and service
  status plan, which supersedes C-001.

### C-003 · Admin service status and internal readiness
- **Status:** approved
- **Interface:** GET /api/admin/access returns 204 for a valid Admin session.
  GET /api/health and GET /api/ready preserve the responses specified in C-001
  after the same authorization check. A missing or expired session yields
  401. Other authenticated roles receive 403. Responses use Cache-Control:
  no-store and a generic server error for lookup failures. The owner is the
  sole production Admin. An explicitly enabled local test Admin is also
  authorized in the local test environment.
  Compose continues to call GET /ready on the unpublished container-local
  backend listener, which runs the four-second readiness probe without a
  session.
- **Consumers:** frontend/src/App.jsx, backend/test/health.test.js,
  backend/test-integration/auth.integration.js and compose.yaml.
- **Evidence:** Owner approved the Admin-only technical pages and local test
  Admin exception.
- **Confirmed:** 2026-11-26

### C-004 · Operator statistics
- **Status:** approved
- **Interface:** `GET /api/admin/statistics` accepts either no dates or both
  `from` and `to` as inclusive `YYYY-MM-DD` dates in `Europe/Bucharest`.
  The default is today and the preceding six calendar days. Invalid ranges
  return 400. Missing or expired sessions return 401 and authenticated residents
  receive 403. Admin and Administrator receive 200 with `period` (the effective
  `from` and `to`), `hourlyUsage` (rows of `room`, local `hour`, `minutes`),
  `ranking` (rows of `email`, `washerMinutes`, `dryerMinutes`, `totalMinutes`
  in descending total order), and `maintenance` (`resolvedCount` and
  `averageMinutes`). Empty series are arrays with no rows. When no reports
  were resolved, `averageMinutes` is null. Responses use `Cache-Control: no-store`.
- **Consumers:** frontend/src/AdminData.jsx and
  backend/test-integration/reservations.integration.js.
- **Evidence:** The owner approved the statistics implementation plan and the
  reporting definitions in [Q-016](OPEN-QUESTIONS.md#q-016--how-are-operator-statistics-calculated).
- **Confirmed:** 2026-11-29

### C-005 · Laundry schedule and dated exceptions
- **Status:** approved
- **Interface:** Operators can GET or PUT `/api/admin/laundry-schedule`.
  GET returns `weekly` (seven entries from Monday, each a window or null),
  `washerMinutes`, `dryerMinutes`, and `exceptions` (objects with `day` and
  `hours`). PUT accepts the weekly entries and two duration fields. A window
  has `opens` and `closes` in local HH:MM. PUT
  `/api/admin/laundry-schedule/exceptions/:day` accepts a window or
  `{ "closed": true }`. DELETE restores the weekly window for that date.
  Invalid inputs return 400 and conflicting changes return 409 with the
  conflicting interval in the message. Successful writes return 204.
  The equipment calendar returns the effective `open`, `opensAt`, `closesAt`
  and `maximumCycleMinutes` for the selected day. Closed days have null opening
  and closing timestamps. Its Live-queue refresh version includes policy changes.
- **Consumers:** frontend/src/AdminData.jsx; frontend/src/AdminLaundrySchedule.jsx;
  frontend/src/LaundryCalendar.jsx; backend/test-integration/reservations.integration.js.
- **Evidence:** The owner approved the configurable schedule and conflict plan in D-042.
- **Confirmed:** 2026-11-29

### C-006 · Configurable laundry timing and suspension threshold
- **Status:** approved
- **Interface:** Admin and Administrator can GET or PUT
  `/api/admin/reservation-timing-policy`. Both use the integer fields
  `confirmationMinutes`, `strikeThreshold`, `handoverMinutes` and
  `queueOfferMinutes`. The ranges are defined in D-045. An invalid update
  returns 400 and a successful update returns 204. Requests without a
  current session return 401. Residents receive 403.
- **Notifications:** When a PUT changes values, save the rules and enqueue
  one policy notice per resident in the same transaction. Each notice lists
  the changed values and uses the delivery rules in D-049. Identical PUTs
  enqueue no notices.
- **Calendar:** In addition to C-005, returns `handoverMinutes` for new
  Reservations. The Reservation's own `confirmBy`, when present, uses its
  stored confirmation window. The existing Live-queue refresh version also
  reflects changes to the current handover. Offers retain their issued
  `expiresAt`.
- **Consumers:** frontend/src/AdminData.jsx; frontend/src/LaundryCalendar.jsx;
  backend/test-integration/reservations.integration.js.
- **Evidence:** D-045.

### C-007 · Application REST API
- **Status:** superseded-by C-008
- **Interface:** The Express backend provides the browser-facing HTTP API under
  `/api`. It uses session cookies for protected operations, JSON for structured
  data, multipart input and private JPEG responses for photos, and Server-Sent
  Events for Live-queue snapshots. C-003 through C-006 define the specific
  service-status, statistics, schedule and Reservation timing contracts.
- **Documentation:** [API.md](../../API.md) lists the routes, access rules,
  request and response formats, and examples.
- **Consumers:** [React frontend](../../frontend/src) and
  [backend integration suites](../../backend/test-integration).
- **Evidence:** D-002 and [Express route composition](../../backend/src/app.js).
  The owner approved documenting the implemented interface and registering it here.

## Consumed

None yet.

## External

None yet.
