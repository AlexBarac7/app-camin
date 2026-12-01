# Căminul Meu REST API

The browser sends requests to `/api` on the application origin. In local
development, use `http://localhost:5173/api` through the Vite proxy. The
backend also listens locally at `http://127.0.0.1:3000/api`. See the
[local setup](README.md#first-run) and [contract register](docs/agents/CONTRACTS.md#c-007--application-rest-api).

- [Authentication and sessions](#authentication-and-sessions)
- [Equipment and Reservations](#equipment-and-reservations)
- [Live-queue](#live-queue)
- [Maintenance reports](#maintenance-reports)
- [Notifications and announcements](#notifications-and-announcements)
- [Administration and service status](#administration-and-service-status)

## Request conventions

- Protected routes use the `camin_session` cookie issued by login. The cookie
  has a 24-hour lifetime and uses `HttpOnly` and `SameSite=Lax`. HTTPS logins
  use a `Secure` cookie. Protected routes return `401` for a missing or expired
  session and generally `403` for insufficient permissions. Some routes return
  `404` when a record is outside the caller's scope.
- **Session** means any signed-in account. **Operator** includes Administrator
  and Admin. **Administrator** and **Admin** refer to individual roles. The
  corresponding values in `GET /api/auth/session` are `resident`,
  `administrator` and `admin`.
- Send `Origin` on writes. Use the exact configured application origin or an
  allowed local origin such as `http://localhost:5173` in development. Send
  `Content-Type: application/json` for JSON bodies. Photo uploads use
  `multipart/form-data`.
- Calendar dates use `YYYY-MM-DD` in `Europe/Bucharest`. Timestamp inputs for
  Reservations use ISO 8601 with an explicit time zone. Equipment IDs are
  integers. IDs backed by PostgreSQL `bigint` are normally JSON strings.
- A `204` response has no body. Errors may return a JSON `message` or `code`,
  a plain-text status message, or an empty body, depending on the route.

## Authentication and sessions

| Method | Path | Access | Request and response |
| --- | --- | --- | --- |
| POST | `/api/auth/request-access` | Public | `{email, replacement?}`, with an optional boolean to request a replacement invitation. `202` with `X-Camin-Access-Status` and an empty body. |
| POST | `/api/auth/activate` | Public | `{token, password}` from the invitation flow. `201` with an empty body. An invalid or expired invitation yields `400` with `code: "invalid_invitation"`. |
| POST | `/api/auth/request-password-reset` | Public | `{email}`. `202` with an empty body for valid addresses, regardless of whether an account exists. |
| POST | `/api/auth/reset-password` | Public | `{token, password}`. `204` and invalidates existing sessions. An invalid or expired token yields `400` with `code: "invalid_password_reset"`. |
| POST | `/api/auth/login` | Public | `{email, password}`. `200` with `{showWelcome}` and `Set-Cookie`. Bad credentials yield `401`. |
| GET | `/api/auth/session` | Session | `200` with `{email, role}`. |
| POST | `/api/auth/logout` | Public | Removes the supplied session when present, clears the cookie and returns `204`. |

Activation and reset accept passwords of 8–128 characters. Invitation tokens
are single-use and expire after 48 hours. Password reset tokens are single-use
and expire after 30 minutes. Invalid input returns `400`. Repeated attempts on
the public credential and access forms can return `429` with `Retry-After`.

`X-Camin-Access-Status` can be `received`, `replacement_received`, `pending`,
`delivery_pending`, `account_exists`, `rejected`, `invite_sent`,
`invite_expired`, `invite_unavailable`, `no_invitation` or `unavailable`.

Export `CAMIN_EXAMPLE_EMAIL` and `CAMIN_EXAMPLE_PASSWORD` for an activated
local test account. This example uses `curl`, `jq` and a temporary cookie jar.

```bash
CAMIN_ORIGIN=http://localhost:5173
CAMIN_COOKIE_JAR=$(mktemp)
jq -n '{email: env.CAMIN_EXAMPLE_EMAIL, password: env.CAMIN_EXAMPLE_PASSWORD}' |
  curl -fsS -c "$CAMIN_COOKIE_JAR" -H "Origin: $CAMIN_ORIGIN" \
    -H 'Content-Type: application/json' --data-binary @- "$CAMIN_ORIGIN/api/auth/login"
curl -fsS -b "$CAMIN_COOKIE_JAR" "$CAMIN_ORIGIN/api/auth/session"
```

The session request returns `200 OK` with the account email and role.

```json
{"email":"resident@example.test","role":"resident"}
```

## Equipment and Reservations

All routes below require a session. The equipment condition endpoints require
an Operator.

| Method | Path | Access | Request and response |
| --- | --- | --- | --- |
| GET | `/api/laundry-machines` | Session | `200` array of equipment with `id`, `name`, `location` and inventory fields `room`, `type`, `label`, `technicalStatus` where available. Add `?availability=1` for `status`, `nextReservation`, `observedAt` and `nextStatusAt`, with inspection or verification details when applicable. |
| GET | `/api/laundry-machines/:machineId/calendar` | Session | Requires `day`. `200` with effective opening times, booking limits, holds, cancellations, Reservations and any active suspension. Invalid date yields `400`. Unknown equipment yields `404`. |
| GET | `/api/laundry-machines/:machineId/quota-availability` | Session | Requires `startsAt`. `200` with `{quotaMinutes, availableMinutes}` for this account and equipment type. Invalid start yields `400`. Unknown equipment yields `404`. |
| POST | `/api/laundry-machines/:machineId/reservations` | Session | `{startsAt, endsAt}`. `201` with the caller's new Reservation. Invalid interval yields `400`. Suspension yields `403`. Unknown equipment yields `404`. Unavailable equipment, overlaps, holds or usage limits yield `409`. |
| DELETE | `/api/laundry-machines/:machineId/reservations/:id` | Owner | Cancels a future Reservation. `204`, `404` if unavailable to the caller, or `409` if already started. |
| POST | `/api/laundry-machines/:machineId/reservations/:id/confirm` | Owner | Confirms attendance within the allowed window. `204`, `404` if unavailable to the caller, or `409` if confirmation is unavailable. |
| POST | `/api/laundry-machines/:machineId/reservations/:id/finish` | Owner | Ends use early and recalculates handover. `204`, `404` if unavailable to the caller, or `409` if the Reservation is outside its eligible in-use period. |
| GET | `/api/equipment-access` | Operator | `204` for a permitted account. |
| POST | `/api/laundry-machines/:id/condition` | Operator | `{action}` with `inspect`, `stop`, `restore` or `notify-inspection`. The last requires the current `inspectionStartedAt` and a nonblank `message` of at most 500 characters. `204` on success, `400` for invalid input, `404` for missing equipment, `409` for a conflicting state, or `422` when there are no recipients for the inspection notice. |

The calendar returns `now`, `open`, `opensAt`, `closesAt`, `latestStart`,
`bookable`, `maximumCycleMinutes`, `handoverMinutes`, `usageQuotaMinutes`,
`holds`, `nextHoldExpiration`, `cancellations`, `reservations` and
`suspension`. Other accounts' Reservations expose only `startsAt` and
`endsAt`. The caller's entries can include `id`, `useEndsAt` and
`confirmBy`. An active suspension is represented as `{until, reason}`;
otherwise `suspension` is `null`.

For a booking, choose a working machine and an interval in its effective
schedule. Start and end are on a five-minute grid, on the same local date,
with the start within the next seven local days. `endsAt` includes handover
when it applies. A block that ends at closing has no handover and may use up
to 15 minutes beyond the usual cycle limit. Use the current calendar and
quota preview to select values.

Example POST body for `/api/laundry-machines/1/reservations` with illustrative
timestamps. Use an available interval from your calendar when trying it.

```json
{"startsAt":"2026-12-01T10:00:00+02:00","endsAt":"2026-12-01T11:15:00+02:00"}
```

The `201 Created` response below reflects a 15-minute handover and a 10-minute
confirmation window.

```json
{
  "id": "42",
  "startsAt": "2026-12-01T08:00:00.000Z",
  "useEndsAt": "2026-12-01T09:00:00.000Z",
  "endsAt": "2026-12-01T09:15:00.000Z",
  "confirmBy": "2026-12-01T08:10:00.000Z"
}
```

A conflicting interval can return `409` with
`{"message":"Intervalul tocmai a fost rezervat. Alege altul."}`.

## Live-queue

| Method | Path | Access | Request and response |
| --- | --- | --- | --- |
| POST | `/api/laundry-machines/:machineId/queue` | Session | `{durationMinutes}` as a positive integer, within the machine's duration limit plus the 15-minute closing allowance. `201` with the queue entry `{id}`. Invalid duration yields `400`. Closed, unavailable or already joined yields `409`. |
| DELETE | `/api/laundry-machines/:machineId/queue` | Session | Withdraws the caller's entry for the machine if present. `204`. |
| POST | `/api/laundry-machines/:machineId/queue/offers/:offerId` | Offer recipient | `{action: "accept"}` or `{action: "decline"}`. Accept returns `201` with a Reservation `{id}`, or `200` on repeated acceptance. Decline returns `204`. Expired or conflicting offers yield `409`. |
| GET | `/api/laundry-machines/:machineId/queue/events` | Session | `200` as `text/event-stream`. Sends the current snapshot, then updated snapshots when state changes. Unknown equipment yields `404`. |

The stream checks for changes every two seconds and closes after about
20 seconds. A browser `EventSource` reconnects to get a new snapshot. The
`calendarVersion` field tells the client when to refresh the calendar.

```bash
curl -fsSN -b "$CAMIN_COOKIE_JAR" "$CAMIN_ORIGIN/api/laundry-machines/1/queue/events"
```

```text
data: {"day":"2026-12-01","open":true,"technicalStatus":"working","calendarVersion":"d41d8cd98f00b204e9800998ecf8427e","joinedElsewhere":false,"entry":{"position":1,"durationMinutes":45},"offer":null}
```

When present, `offer` contains `id`, `immediate`, `startsAt`, `endsAt` and
`expiresAt`. `entry` is `null` when the caller has no entry for this machine.

## Staged photos

`POST /api/photo-uploads` accepts JSON `{purpose}` with `report` for a Resident
or `announcement` for an Administrator. It returns `201` with `{id, uploadUrl,
expiresAt}`. Send the raw file bytes to `uploadUrl` with `PUT` and no session
cookie, then submit the grant ID with the report or announcement within 15
minutes. Invalid input returns `400`, an invalid session or role returns `401`
or `403`, eight outstanding grants returns `429`, and unavailable storage returns
`503`. Each photo is limited to 10 MiB. Signed URLs are private credentials and
should not be logged or shared.

## Maintenance reports

| Method | Path | Access | Request and response |
| --- | --- | --- | --- |
| GET | `/api/laundry-reports` | Session | `200` with `{items}` for the caller's own reports. |
| GET | `/api/laundry-reports/operator` | Operator | `200` with `{items}` across residents, including equipment state and revision when applicable. |
| POST | `/api/laundry-reports` | Resident | JSON or multipart input. JSON may include `photoUploadId` for a staged photo. `201` with `{id}`. Invalid fields yield `400`. Unknown equipment or foreign grant yields `404`. An expired, unuploaded or already attached grant yields `409`. Oversize photo yields `413`, invalid image `422`, and unavailable storage `503`. |
| GET | `/api/laundry-reports/:id/photo` | Author or Operator | `200` with private `image/jpeg`. Missing or inaccessible photo yields `404`. Storage failure yields `503`. |
| POST | `/api/laundry-reports/:id/take` | Operator | `{priority}` with `low`, `normal` or `urgent`. `204` on success. |
| POST | `/api/laundry-reports/:id/resolve` | Operator | For equipment reports, send `{machineRevision}` as the string returned by the operator list. General reports require no fields. `204` on success and `409` if untaken or the revision has changed. |
| POST | `/api/laundry-reports/:id/verify` | Author | No body required. `204` on success, `404` when outside the caller's scope, or `409` if unresolved. |

An equipment report uses `machineId` and `description`, with
`category: "laundry-equipment"` optional. For a room or shared space, send
`category` (`plumbing`, `electrical`, `furniture`, `cleaning` or `other`),
`locationType` (`room` or `shared`), `location`, `description`, and
optionally `floor`. A multipart request can include one file in `photo`
up to 10 MiB. List items include the location, timestamps, `hasPhoto` and a
`status` of `new`, `taken`, `resolved` or `verified`.

```bash
curl -fsS -b "$CAMIN_COOKIE_JAR" -H "Origin: $CAMIN_ORIGIN" \
  -H 'Content-Type: application/json' \
  --data '{"category":"electrical","locationType":"shared","location":"Hol etaj 2","floor":"2","description":"Lumina de pe hol nu funcționează."}' \
  "$CAMIN_ORIGIN/api/laundry-reports"
```

The API returns `201 Created` with the new report ID, for example `{"id":"18"}`.

## Notifications and announcements

| Method | Path | Access | Request and response |
| --- | --- | --- | --- |
| GET | `/api/notifications` | Session | `200` with `{pushPublicKey, now, strikeProgress, items}` for the caller. `pushPublicKey` can be `null`. Items include `id`, `kind`, `message`, `createdAt`, `readAt`, equipment references and any report, Reservation, announcement or offer details. |
| GET | `/api/notifications/unread-count` | Session | `200` with `{unreadCount}`. |
| PUT | `/api/notifications/:id/read` | Recipient | Acknowledges the notification. `200` with `{readAt}`, or `404`. |
| PUT | `/api/notifications/:id/confirm` | Recipient | Confirms an announcement using the notification ID. `200` with `{confirmedAt}`, or `404`. |
| POST | `/api/notifications/offers/:id` | Offer recipient | Answers a restoration offer with `{action: "accept"}` or `{action: "decline"}`. Accept returns `201` with a Reservation `{id}`, or `200` on repeated acceptance. Decline returns `204`. Expired or conflicting offers yield `409`. |
| PUT | `/api/notifications/push-subscription` | Session | Browser subscription `{endpoint, keys:{p256dh, auth}}`. `204`, `400` for invalid input, `409` for an endpoint owned by another account, or `503` if Push is unconfigured. |
| DELETE | `/api/notifications/push-subscription` | Session | `{endpoint}`. `204` with `X-Push-Subscription-Removed: true` or `false`. Invalid endpoint yields `400`. |
| GET | `/api/notifications/announcements` | Administrator | `200` array of the caller's announcements with `id`, `message`, `createdAt` and `photoIds`. |
| POST | `/api/notifications/announcements` | Administrator | JSON `{requestId, message, photoUploadIds?}`, or multipart with the same fields and up to four files in `photos` (10 MiB each). `201` with `{id}`, or `200` with the same ID on retry by the same author and request ID. Invalid input yields `400`, foreign grant `404`, unavailable, expired or attached grant `409`, oversized file `413`, invalid image `422`, and unavailable storage `503`. |
| GET | `/api/notifications/announcements/:id` | Administrator author | `200` with `{recipients}`, containing `{email, confirmedAt}` entries. Missing or inaccessible announcements yield `404`. |
| GET | `/api/notifications/announcements/:id/photos/:photoId` | Administrator author or recipient | `200` with private `image/jpeg`. Missing or inaccessible photo yields `404`. Storage failure yields `503`. |

`requestId` is a UUID. The announcement message can contain up to 2,000
characters. Read acknowledgement and announcement confirmation are separate
actions.

```bash
curl -fsS -b "$CAMIN_COOKIE_JAR" "$CAMIN_ORIGIN/api/notifications/unread-count"
```

With two unread notifications, the API returns `200 OK` with `{"unreadCount":2}`.

An Administrator can publish the following message with
`POST /api/notifications/announcements`.

```json
{"requestId":"f95a0e84-1ae6-4c13-ae2b-d460705c71a4","message":"Apa va fi oprită joi, între 09:00 și 11:00."}
```

The API returns `201 Created` with the announcement ID, for example `{"id":"7"}`.

## Administration and service status

### Admin-only routes

| Method | Path | Request and response |
| --- | --- | --- |
| GET | `/api/admin/access-requests` | `200` array of requests with `id`, `email`, `requestedAt` and `delivery`, plus `rejected: true` when applicable. |
| POST | `/api/admin/access-requests/:id/approve` | Approves an access request and sends an invitation. `201` with `{delivery: "sent"}`. |
| POST | `/api/admin/access-requests/:id/retry` | Retries invitation delivery. `201` with `{delivery: "sent"}`. |
| POST | `/api/admin/access-requests/:id/reject` | Rejects the request and sends a notice. `200` with `{delivery: "sent"}`. |
| POST | `/api/admin/access-requests/:id/retry-rejection` | Retries the rejection notice. `200` with `{delivery: "sent"}`. |
| POST | `/api/admin/account-role` | `{email, role}` for an eligible account. Role accepts `administrator` or `resident`. `204`, `400` for invalid input, or `404` for an ineligible or missing account. |
| GET | `/api/admin/database/:table` | Tables `equipment`, `reservations`, `migrations` and `accounts`. Optional `page` (default 1, 25 rows per page). `200` with `{page, hasNext, columns, rows}`. Unknown table yields `404`. Invalid page yields `400`. |
| GET | `/api/admin/access` | `204` for a valid Admin session. |
| GET | `/api/health` | `200` with `{status: "ok", message: "Backend is running."}`. |
| GET | `/api/ready` | `200` with `{status: "ok", database: "connected", message: "PostgreSQL connection successful."}`, or `503` with `status: "error"` and `database: "unavailable"`. |

The access-request writes require no body. An invalid request ID yields
`404` and a request that changed state yields `409`. An invitation can
return `422` for an invalid stored email or `503` when SMTP is unconfigured.
A delivery failure returns `502`. The rejection is recorded even when its
email fails. See [C-003](docs/agents/CONTRACTS.md#c-003--admin-service-status-and-internal-readiness)
for the Admin status endpoints and the separate, unpublished Compose readiness listener.

### Operator routes

| Method | Path | Request and response |
| --- | --- | --- |
| GET | `/api/admin/reservations` | Optional `machineId`, `day`, `status` (`active` or `cancelled`), `reservationId` and `page`. `200` with `{page, hasNext, items}`, 25 items per page. Invalid filters yield `400`. |
| POST | `/api/admin/reservations/:id/strike-correction` | `{reason}`, trimmed and 1–500 characters. `204`, `400` for invalid reason, or `404` if there is no correctable strike. |
| GET | `/api/admin/statistics` | Optional inclusive `from` and `to` together. Defaults to today and the previous six local days. `200` with `{period, hourlyUsage, ranking, maintenance}`. Invalid range yields `400`. |
| GET / PUT | `/api/admin/laundry-schedule` | GET returns `{weekly, washerMinutes, dryerMinutes, exceptions}`. PUT accepts the first three fields and returns `204`. Invalid input yields `400`. A conflict with a Reservation or offer yields `409`. |
| PUT / DELETE | `/api/admin/laundry-schedule/exceptions/:day` | PUT accepts `{opens, closes}` or `{closed: true}`. DELETE restores the weekly schedule for that date. `204`, `400` for invalid date/window, or `409` for a conflict. |
| GET / PUT | `/api/admin/reservation-attendance-policy` | GET returns `{strikeWindowDays, suspensionHours}`. PUT accepts both positive integers and returns `204`, or `400` outside the supported ranges (1–365,000 days and 1–8,760,000 hours). |
| GET / PUT | `/api/admin/reservation-timing-policy` | GET returns `{confirmationMinutes, strikeThreshold, handoverMinutes, queueOfferMinutes}`. PUT accepts all four integers and returns `204`, or `400` for invalid values. |
| GET / PUT | `/api/admin/reservation-daily-limit` | GET returns `{dailyLimit}`. PUT accepts a positive integer in that field and returns `204`, or `400`. |
| GET / PUT | `/api/admin/reservation-usage-quotas` | GET returns `{washerMinutes, dryerMinutes}` for the rolling seven-day window. PUT accepts both positive integers and returns `204`, or `400`. |

Weekly schedules contain seven entries from Monday to Sunday. Each is
`null` for a closed day or `{opens, closes}` in local `HH:MM` on a
five-minute grid, with opening before closing. Cycle durations are 1–1,440
minutes. Timing policy ranges are 1–60 confirmation minutes, 1–20 strikes,
0–60 handover minutes in five-minute increments, and 1–30 queue offer minutes.
See [C-004](docs/agents/CONTRACTS.md#c-004--operator-statistics),
[C-005](docs/agents/CONTRACTS.md#c-005--laundry-schedule-and-dated-exceptions) and
[C-006](docs/agents/CONTRACTS.md#c-006--configurable-laundry-timing-and-suspension-threshold).

Example GET as an Operator. Sign in with an Operator account for this request.

```bash
curl -fsS -b "$CAMIN_COOKIE_JAR" \
  "$CAMIN_ORIGIN/api/admin/statistics?from=2026-11-23&to=2026-11-29"
```

The API returns `200 OK` for a period without activity.

```json
{
  "period": {"from":"2026-11-23","to":"2026-11-29"},
  "hourlyUsage": [],
  "ranking": [],
  "maintenance": {"resolvedCount":0,"averageMinutes":null}
}
```
