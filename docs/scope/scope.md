# Scope for app-camin

Your app lets residents reserve laundry equipment and report maintenance issues. It gives residence staff tools to manage access, equipment and laundry rules.

**Build approach:** Tracer Bullet (prove one real flow through the browser, API, database and worker).
**Workflow:** Beta (`/check verify`, then `/test` after `/develop`).

## At a glance

| # | Feature | Phase | Status |
|---|---|---|---|
| 1 | Local application and database setup | Foundation | existing |
| 2 | Resident access and operator roles | Pilot | existing |
| 3 | Laundry Reservations and Live-queue | Pilot | existing |
| 4 | Maintenance reports | Pilot | existing |
| 5 | Operator tools and notifications | Pilot | existing |
| 6 | Vercel deployment | University demonstration | in-progress |

## Foundation

### 1. Local application and database setup · existing
Docker Compose runs the app and applies PostgreSQL migrations before the API starts.
Code in [Compose](../../compose.yaml) and [database migrations](../../backend/migrations/).

## Pilot

### 2. Resident access and operator roles · existing
Residents can request access, accept an invitation, sign in and reset their password. Operator permissions govern access to staff tools.
Code in [account routes](../../backend/src/modules/auth/) and [resident access](../../frontend/src/ResidentAccess.jsx).

### 3. Laundry Reservations and Live-queue · existing
Residents can reserve equipment, confirm or end use, and join the Live-queue. The app applies schedule, quota and attendance rules.
Code in [laundry routes](../../backend/src/modules/laundry/) and [the calendar](../../frontend/src/LaundryCalendar.jsx).

### 4. Maintenance reports · existing
Residents can report issues with equipment, rooms and shared spaces. Operators can review reports and resolve them, with photos available to authorized users.
Code in [report routes](../../backend/src/modules/laundry/reports.routes.js) and [the reports screen](../../frontend/src/LaundryReports.jsx).

### 5. Operator tools and notifications · existing
Operators can manage laundry settings, publish announcements and view activity. The app delivers notices through the inbox, Web Push or email as applicable.
Code in [operator routes](../../backend/src/modules/admin/) and [notification services](../../backend/src/modules/notifications/).

## University demonstration

### 6. Vercel deployment · in-progress
Host the university demonstration frontend and API on Vercel and use one Supabase project with synthetic data. Run the worker during demonstrations for scheduled laundry jobs and notifications.

**Done when:** After an authorized deployment, a test account can sign in and make a Reservation over HTTPS, Live-queue updates in the browser, and the manually started worker processes a scheduled job and sends a notification.

Code in [backend](../../backend/src/), [frontend](../../frontend/src/), [Vercel configuration](../../vercel.json) and [worker configuration](../../compose.worker.yaml).

- [x] Design it (spec): [0001 Vercel deployment](../specs/0001-vercel-deployment/index.md)
- [ ] Build it: `/develop Vercel deployment`
  - [ ] Verify a Reservation, Live-queue updates and scheduled delivery in the demonstration (AC-1, AC-2, AC-3).
  - [ ] Verify staged photo uploads and authorized downloads on Vercel (AC-4).
  - [ ] Verify the demonstration setup and worker health (AC-5, AC-6).
- [ ] Verify it: `/check verify Vercel deployment`
- [ ] Test it: `/test Vercel deployment`

## Legend

`existing` marks features already in the app. `planned` marks work still to start. When a planned feature needs a decision, you can start with its `/architect` command.
