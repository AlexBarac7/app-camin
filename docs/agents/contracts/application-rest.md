# Application REST API

## C-008 · Application REST API with staged production photo uploads
- **Status:** approved
- **Interface:** Express serves the browser API under `/api` using session
  cookies, JSON, private JPEG responses and Server-Sent Events for
  Live-queue. C-003 through C-006 still govern readiness, statistics, schedules
  and Reservation timing. The staged upload additions apply when D-047 is built.
- **Grant:** Same origin `POST /api/photo-uploads` accepts JSON `purpose` of
  `report` for a signed in Resident or `announcement` for a signed in
  Administrator. It returns `201` with UUID `id`, `uploadUrl`, and
  `expiresAt`. Invalid purpose yields `400`, invalid session or role yields
  `401` or `403`, the outstanding grant limit yields `429`, and storage
  unavailability yields `503`. The browser sends one file per signed URL
  directly to private staging storage without its session cookie.
- **Attachment:** `POST /api/laundry-reports` accepts optional UUID
  `photoUploadId` in its current JSON form. `POST /api/notifications/announcements`
  accepts optional ordered UUID array `photoUploadIds` in its current JSON
  form, with at most four distinct entries. Both use the existing session,
  role, and submission result rules. Invalid UUIDs, duplicate IDs, and too
  many IDs yield `400`. Unknown, foreign or wrong purpose grants yield
  `404`. An unuploaded, expired or attached grant yields `409`, except an
  established announcement request ID replay still returns the prior ID.
  Oversized files yield `413`, invalid image bytes yield `422`, and
  unavailable storage yields `503`. Each file is limited to 10 MiB.
- **Compatibility:** Local multipart and JSON submissions without photos stay
  available. On Vercel the provider can reject full size multipart before
  Express sees it, so the deployed browser uses staged uploads. Authorized
  photo GETs retain the private JPEG type and access rules.
- **Documentation:** [API.md](../../../API.md) documents the implemented API.
  Update it when staged photos are implemented.
- **Consumers:** [Resident reports](../../../frontend/src/LaundryReports.jsx),
  [Administrator announcements](../../../frontend/src/AdminAnnouncements.jsx),
  and [authentication](../../../backend/test-integration/auth.integration.js)
  and [Reservation](../../../backend/test-integration/reservations.integration.js)
  integration tests.
- **Evidence:** The owner approved replacing C-007 as part of
  [spec 0001](../../specs/0001-vercel-deployment/index.md).
- **Confirmed:** 2026-11-30
