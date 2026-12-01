# AI work log — app-camin

This journal records the owner's requests, the assistant's work, and the checks performed.
It adapts the Graffino session journal to the project's base setup.
Add new entries at the top, in reverse chronological order.

## 2026-12-01 · Recover interrupted notification delivery

Tool: Codex (free-form chat prompt, regression tests and approved fix).

What I asked for (briefly): Check two findings from the project evaluation
and recover notifications affected by an expired Push subscription or a worker
interruption before SMTP starts.

What I received: The worker now queues email for relevant alerts pending on
the last Push subscription when the provider rejects it with 404 or 410. The
email worker uses an expiring lease before marking the SMTP attempt as
started. Separate PostgreSQL tests reproduce both findings on the previous
code and verify the new behavior with simulated Push and SMTP responses.
[D-049](docs/agents/decisions/laundry-decisions.md#d-049--recover-laundry-notification-delivery-after-push-rejection-and-worker-interruption)
records the updated delivery rules.

What I did with it: I approved both changes and kept the existing policy
for an unknown result after the SMTP attempt has been marked as started.

## 2026-12-01 · Verify the hosted demonstration

Tool: Codex (free-form chat prompt and owner testing).

What I asked for (briefly): Give me a test sequence before bringing the
deployment branch into `main`.

What I received: A sequence for account recovery, Reservations, Live-queue,
notifications, maintenance photos and worker health. The 53 backend tests,
frontend build, ledger validation and Compose configuration checks passed.
PostgreSQL integration checks covered migrations, authentication, Reservations
and photo uploads on disposable databases. After the password reset fix, the
authentication integration suite passed again. Chrome loaded the hosted
sign-in screen from the home page and the direct access requests URL.

What I did with it: I tested the Reservation and Live-queue workflow and
received both Web Push and email for Live-queue. I submitted a maintenance
report with a camera photo and opened and zoomed the photo from the report.
The Administrator received a notification and Admin received email with Push
alerts disabled. The resident received Web Push when the report was taken
over and again when it was resolved. I asked to prepare `SUBMISSION.md`
before the pull request.

## 2026-12-01 · Restore password reset email on Vercel

Tool: Codex (free-form chat prompt, diagnosis, approved fix and deployment).

What I asked for (briefly): Find out why **Am uitat parola** accepted my
request without an email reaching my inbox.

What I received: Vercel reported an email error. The password update had
reached a new deployment, and the public demo address was still serving the
prior deployment. We promoted the new deployment and reproduced the failure.
The API returned `202` before SMTP finished, and Vercel logged a reset failure
under a later session request. Commit `7336e0d` registers the SMTP promise with
`waitUntil` before returning the generic response and logs a fixed error category
on failure. A new regression test failed before the fix and passed afterward.
The fix was deployed and promoted to the public demo address.

What I did with it: I approved the fix and its deployment. I requested a
reset on the new version, received the email, changed the password and signed
in with the new password.

## 2026-12-01 · Restore the demo worker and verify Admin email

Tool: Codex (free-form chat prompt and Docker Compose diagnosis).

What I asked for (briefly): Explain why a new access request appeared in the
app and no email arrived, then help restore the worker.

What I received: Docker had stopped at the PostgreSQL CA certificate mount.
The certificate was moved to the WSL file system and the new mount was
verified. Recreating the worker exposed missing demonstration environment
variables. The recovered launch script loaded saved SMTP and Web Push
settings from Windows Credential Manager and prompted privately for the
PostgreSQL and storage credentials. Docker reported a healthy worker on the
new mount, and the Gmail SMTP authentication check passed.

What I did with it: I supplied the required values in the terminal, then
submitted a fresh test access request and confirmed that the Admin alert
arrived in my inbox.

## 2026-11-30 · Prepare and deploy the university demonstration

Tool: Codex (free-form chat prompt, deployment planning and authorized rollout).

What I asked for (briefly): Prepare an HTTPS deployment for the university
demonstration using free services and a worker I can start when needed.

What I received: The `feature/vercel-deployment` branch adds a Vercel deployment
for the frontend and API, a separate Compose worker and private photo uploads
backed by Supabase Storage. Migration 033 tracks temporary photo upload grants.
The first hosted iterations corrected the Supabase integration password
handling and configured direct browser links to load the frontend. The
demonstration guide records environment setup, approved migration access and
worker operation. [Deployment spec](docs/specs/0001-vercel-deployment/index.md)
and [demonstration guide](docs/RELEASE.md).

What I did with it: I approved one demonstration environment with synthetic
data, a manually started worker and no paid subscription. I authorized the
demonstration deployment and temporary project access for the initial
database migrations. [D-048](docs/agents/DECISIONS.md#d-048--use-one-university-demonstration-environment).

## 2026-11-30 · Apply database migrations during local Compose startup

Tool: Codex (free-form chat prompt, followed by the repository's build workflow).

What I asked for (briefly): Have Docker Compose initialize PostgreSQL before
the API starts so local setup needs one Compose command.

What I received: A one-shot migration service, an updated quick start and
decision D-046. In a separate checkout with an empty volume, Compose was
ready in 21.4 seconds with 32 migrations applied and 30 equipment records.
Admin setup, login, readiness and catalog reads succeeded. A restart reused
the same account and session. A migration connection failure blocked API
and frontend startup. Backend tests, the frontend build and ledger checks
passed.

What I did with it: I approved automatic local migrations and chose to keep
the existing, explicit setup for the first Admin account.

## 2026-11-30 · Document the implemented REST API

Tool: Codex (free-form chat prompt, followed by `/plan` and `/build`).

What I asked for (briefly): Document the REST API as implemented and link the
documentation from the contract register.

What I received: [API.md](API.md) covers 63 HTTP operations with role
requirements and request and response examples. The route inventory,
examples, local API checks, backend tests, frontend build and ledger
validation passed.

What I did with it: I approved the documentation plan and the C-007
entry, confirmed that `scrypt` meets the password hashing requirement, and
asked to publish the documentation branch.

## 2026-11-30 · Make four laundry rules configurable

Tool: Codex (GPT-6). Command or prompt type not recorded.

What I asked for (briefly): Make the confirmation window, suspension threshold,
equipment handover and Live-queue offer validity editable.

What I received: The fields were added under **Istoricul rezervărilor → Reguli de
rezervare** and linked to instructions visible only in the Administrator's
usage guide. Migration 032 keeps the existing defaults and preserves the timing
of issued Reservations and offers. A threshold change takes effect when the
next strike is evaluated and preserves active suspensions.

Each changed save creates one notice per resident listing the new values.
Repeated or simultaneous saves of identical values produce no duplicate notice.
Residents receive the notice in the app and through Web Push when subscribed
or email when no subscription exists. D-045 and C-006 record the behavior.

All 21 backend tests and 56 PostgreSQL 17 integration tests passed. The
frontend build and ledger validation passed. Chromium verified the settings
and guide access. Migration 032 was applied to the local database.

What I did with it: I approved making the four rules configurable. I changed a rule
as Administrator and confirmed real delivery through Web Push on a subscribed
account and email on a separate account without a subscription.

## 2026-11-30 · Shorten and refresh repository documentation

Tool: Codex (GPT-6). Command or prompt type not recorded.

What I asked for (briefly): Shorten the README and bring the technical
documentation up to date.

What I received: The README covers the app's purpose, startup, environment
variables, a short architecture diagram, implementation status and checks.
The local development guide holds migration, test account, SMTP, Web Push and
storage procedures. The architecture page describes the running modules,
permissions and delivery flows. The repository guide, screen registry and
journal links to moved sections were updated.

The design guide and screen registry were translated into English. Other
repository documentation was reviewed for mixed-language prose. The project
brief, interview, survey and quoted Romanian interface text were preserved as
source material. The invitation and SMTP flow was documented in the README,
and the interview contacts were credited.

Backend tests, the frontend build, ledger validation and the diff check
passed. Relative documentation links and the Compose configuration were
validated.

What I did with it: I supplied the interview contacts' names and roles for the
credits. The journal does not record a separate review after delivery.

## 2026-11-30 · Restore device alerts after signing back in

Tool: Codex (GPT-6). Command or prompt type not recorded.

What I asked for (briefly): Investigate why device alerts appeared disabled on
every sign-in and restore the saved preference.

What I received: Sign-out had removed both the server registration and the
browser subscription. The updated flow detaches the server registration and
remembers the account's choice on that origin. Signing back in to the same
account reuses the browser subscription when browser permission remains
granted. A new device still requires opt-in, and the disable button saves the
opt-out.

Chromium with simulated accounts and Push APIs verified reactivation after
sign-in, account switching and explicit opt-out. The PostgreSQL suite verified
that detaching reports whether that account owned the subscription. All 75
backend and integration tests, the frontend build, and the ledger and
whitespace checks passed.

What I did with it: I reported that alerts appeared disabled on every sign-in.
The journal does not record my acceptance of the fix.

## 2026-11-30 · Email fallback for Web Push alerts

Tool: Codex (GPT-6). Command or prompt type not recorded.

What I asked for (briefly): Extend email fallback to every Web Push alert.

What I received: D-044 extends the end-reminder rule to reservations, Live-queue,
equipment, maintenance, administrator announcements and changes to usage rules.
Access requests keep their existing dedicated email delivery. Migration 031
preserves the existing end-reminder jobs and extends their queue. The notice
and its delivery jobs share a subscription snapshot. The worker checks offer
and Reservation state before sending, and each email links to its authenticated
notice. The README and guide were updated.

The announcement test initially found no fallback job. The new tests then
verified channel selection, concurrent claims and skipping expired offers and
cancelled reminders. All 75 backend and PostgreSQL tests passed, along with
the frontend build and ledger check. Mailpit verified the subject, message and
link using a fictitious address. The migration was applied to the local
development database.

What I did with it: I confirmed the schedule notifications appeared on a
physical phone and approved extending the fallback. The journal does not
record a separate acceptance test by me for the new fallback.

## 2026-11-30 · Document the laundry rules in the usage guide

Tool: Codex (GPT-6). Command or prompt type not recorded.

What I asked for (briefly): Add a guide for Admin and Administrator covering the
settings they can change and the messages residents receive.

What I received: The operator-only topic explains the weekly schedule, maximum
cycle durations, dated exceptions, conflicts with protected intervals, the
daily limit and rolling quotas. The shared **Notificări** topic explains how a
resident reads a dated exception and checks the calendar for that date.

The frontend build, ledger check and diff check passed. Chromium verified the
operator topic for Admin and Administrator and the shared topic for all three
roles, using simulated sessions over the local HTTPS route.

What I did with it: The journal records the browser checks performed by the
assistant. My follow-up after receiving the guide was not recorded.

## 2026-11-29 · Notify residents when the weekly hours change

Tool: Codex (GPT-6). Command or prompt type not recorded.

What I asked for (briefly): Include changes to weekly hours in the notifications
residents receive. The existing rule covered dated exceptions and quotas.

What I received: D-043 superseded D-042. A successful weekly change now creates
one notice listing the changed days and their new hours or closure. The save
records in-app notices and Web Push jobs in the same transaction. An identical
save creates no extra notice.

The new integration case initially found zero notices and then verified one
notice per resident, opt-in Push delivery and that a duration-only change
creates no notice. All 44 Reservation integration tests and 21 backend tests
passed. The frontend build and ledger check passed. After a backend restart,
the private Tailscale HTTPS page returned HTTP 200.

What I did with it: I reproduced the missing resident notice on my phone,
verified that the weekly hours were saved and approved including weekly
changes. Receipt of the new Push message on a physical device was left for
manual testing.

## 2026-11-29 · Configurable laundry hours and dated exceptions

Tool: Codex (GPT-6). Command or prompt type not recorded.

What I asked for (briefly): Configure a shared weekly schedule for both laundry
rooms and the drying room, separate washer and dryer cycle maxima, and
exceptions that replace the hours for one date.

What I received: Admin and Administrator can edit these settings under
**Rezervări → Reguli de utilizare**. Migration 030 seeds the existing hours
and durations. The same effective window governs the calendar, quota preview,
Live-queue and restoration offers. The handover exception moves with closing
time. A change that would invalidate a protected interval rolls back and
identifies the conflict to the operator. The transaction records notices and
delivery jobs alongside the change. D-042 records the original policy, C-005
the API and candidate PATTERN-021 the locking approach.

All 73 backend and PostgreSQL tests passed, as did the frontend build and
ledger check. The tests covered conflict rollback, repeated saves, the
effective closing rule and a concurrent booking. Chromium verified saving an
exception at phone and desktop widths and finding the resident notice in the
inbox. Migration 030 was applied locally. Private HTTPS access over Tailscale
was restored for phone testing and the frontend was rebuilt with the updated
Push service worker.

What I did with it: I approved the schedule and selected in-app and opt-in
Web Push notices for effective dated exceptions and rolling quota changes.

## 2026-11-29 · Operator statistics

Tool: Codex (GPT-6). Command or prompt type not recorded.

What I asked for (briefly): Add an operator-only **Statistici** page for laundry
use and maintenance resolution time.

What I received: The page shows confirmed laundry minutes by room and local hour,
a resident ranking split by washer and dryer use, and average elapsed
resolution time for all maintenance reports resolved during the selected
period. The default includes today and the preceding six calendar days in
Europe/Bucharest. Usage starts at confirmation and ends at the earlier of
the recorded use end, an interruption or the time of calculation. PostgreSQL
aggregates the existing data under C-004. Q-016 records the calculation rules.

The new tests initially received HTTP 404 for the missing route. All 70 backend
and PostgreSQL tests passed after implementation. The frontend build, ledger
check and Chromium checks at phone and desktop widths passed. The integration
run used isolated PostgreSQL while Docker Desktop was stopped. The statistics
were committed as `30235fa` on `feat/admin-statistics`, based on
`feat/laundry-daily-limits`.

What I did with it: I approved the operator-only page and asked to bring the
local Compose stack back up with the existing database.

## 2026-11-29 · Show the resident's usage quota in the calendar

Tool: Codex (GPT-6). Command or prompt type not recorded.

What I asked for (briefly): Show the equipment type's configured quota and the
longest usage duration allowed by the quota from the selected start time.

What I received: The equipment calendar warns before confirmation when the
chosen duration exceeds the quota. The signed-in resident's preview is
recalculated after cancellation or early finish. The booking still checks
the quota in its transaction. D-040 records the approved behavior and Q-015
records the answer. The architecture, README and resident guide were updated.

The preview evaluates the server's valid cycle ends together in PostgreSQL.
It shares the rolling-window calculation with the three booking paths and
requires no new migration. The five added cases cover session and start
validation, account and equipment separation, a window boundary and the
booking verdict, cancellation and early finish, and the closing exception.
The preview requests initially returned `404` before the route was added.
All 36 Reservation integration cases, 4 authentication integration cases,
5 migration integration cases and 20 backend tests passed. The frontend
build, ledger, diff and quiet Compose configuration checks also passed. The
running frontend served the new calendar code and the backend readiness
endpoint returned HTTP 200.

What I did with it: I approved the preview and confirmed in the browser that
the quota information displayed as expected with a resident account.

## 2026-11-29 · Rolling seven-day laundry usage quotas

**Model:** GPT-6 (Codex).

The owner approved D-039 and its implementation plan for the two laundry rooms
and the drying room. Each resident starts with separate quotas of 30 hours for
washers and 40 hours for dryers in any 168-hour window. The existing daily
and simultaneous Reservation limits also apply. Migration 029 adds both
settings. Administrator and Admin can edit them under **Rezervări → Cote pe
7 zile, per rezident**.

Calendar bookings, Live-queue claims and restoration offers check the planned
usage interval under the existing resident lock. The check excludes handover
and includes usage allowed at closing. A cancellation before start releases
the planned minutes. A no-show counts as zero usage. Ending a 60-minute
Reservation after 40 minutes returns the unused 20 minutes to the quota.
Lowering a quota preserves saved Reservations.

Added 11 PostgreSQL test cases for the quotas, including pre-start cancellation,
early finish, the 168-hour boundary, future and concurrent bookings, and
offer acceptance. Before enforcement was added, over-quota bookings returned
`201` where the tests expected `409`. All 31 reservation tests, 4 authentication
integration tests, 5 migration integration tests and 20 backend tests passed.
The frontend build, ledger lint, diff check and Compose configuration check
also passed. Migration 029 first ran on disposable PostgreSQL.

At the owner's request, rebuilt the backend, applied migration 029 to the
existing local database, and started the Compose services with the existing
configuration. The frontend returned HTTP 200. The quota endpoint returned
401 through the frontend proxy without a session. PostgreSQL confirmed the
starting quotas of 1,800 and 2,400 minutes and the daily limit of two.
The owner confirmed the browser checklist passed. The quota change saved and
persisted after reload. A second washer Reservation on another operating day
was blocked while a dryer Reservation was allowed. Cancelling the first washer
Reservation before start allowed the previously blocked booking.

## 2026-11-28 · End the Saturday laundry test

**Model:** GPT-6 (Codex).

The owner confirmed that the booking limit worked and ended the temporary
Saturday test. The local backend was recreated with the standard Compose
configuration. Calendar booking and Live-queue checks confirmed Saturday
was closed and Monday was open. The backend returned ready.

At the owner's request, a single PostgreSQL transaction removed the Saturday
laundry test data. It deleted 16 Reservations, 67 linked notices and their
delivery records, seven strikes and one suspension. There were no Saturday
queue entries or restoration offers, and the suspension had no cancellations
in other days. A read-only check confirmed zero remaining Saturday test
Reservations, strikes or suspensions. Access requests and announcements were
outside the cleanup scope.

## 2026-11-28 · Daily and simultaneous laundry Reservation limits

**Model:** GPT-6 (Codex).

The owner approved D-038 and its implementation plan. The pilot starts with
two Reservations per resident per local day of use, shared by washers and
dryers. A resident can use one washer and one dryer at the same time. The
overlap check includes handover and applies to calendar bookings, Live-queue
claims and restoration offers. An early cancellation frees a daily slot. A
no-show consumes one. A resumed Reservation and its original count as one.
If a pre-start cancellation freed a slot that the resident has since filled,
accepting the restoration requires freeing a slot first.

Migration 028 adds the limit and an index by resident and start time. The
three booking paths reuse the existing resident lock to serialize concurrent
bookings for different machines. Admin and Administrator can edit the limit
in **Rezervări → Limită zilnică**. Lowering the limit preserves existing
Reservations. The README and Romanian resident guide describe the rule.

The new PostgreSQL tests initially returned `201` for bookings that should
return `409`. The reservation suite covers both equipment types, the local
day, cancellation, no-show, restoration, concurrent requests and operator
permissions. Existing scenario fixtures were adjusted to respect the new
overlap rule while preserving the original expectations.

All 20 backend tests and all 27 PostgreSQL integration tests passed. The
frontend build, ledger lint, diff check and quiet Compose configuration check
passed. Migration 028 first ran against disposable PostgreSQL databases. Visual
acceptance remains pending.

The owner reported three simultaneous washer bookings at 19:40. The local
Saturday test configuration was still mounting a pre-D-038 calendar route,
and the running database listed migration 027 as its latest migration.
The added 19:40–20:00 regression passed on disposable PostgreSQL. It accepts
one washer, rejects a second washer and accepts an overlapping dryer. After the
owner authorized the local update, the backend image was rebuilt, migration 028
was applied, and the backend was recreated with the Saturday schedule retained.
The backend readiness check passed. A read-only check of the live 19:40 booking
returned the washer-overlap conflict with the daily limit configured at two.

## 2026-11-28 · Notify Admin by Web Push and email about access requests

**Model:** GPT-6 (Codex).

The owner approved D-037. Each new or explicitly reopened access request
creates an Admin inbox notice, a push job for each subscribed Admin device
and one email job per Admin account in the same transaction. A duplicate
submission while the request is pending creates no deliveries. The SMTP
worker rechecks the Admin role before sending and retries only an explicit
temporary rejection, up to three attempts. The email opens **Cereri de
acces**, including after sign-in.

The PostgreSQL regression first showed the missing push job. It now covers
concurrent duplicate requests, reopening an existing request, the Admin-only
recipient, SMTP deferral and concurrent worker claims. All backend tests,
the three PostgreSQL suites, frontend build and ledger checks passed.
Mailpit received one message with the expected subject and protected link.
Migration 027 was applied in Compose, and the rebuilt backend returned
healthy with SMTP and Web Push configured.
The owner confirmed that a real access request reached Gmail. The missing
Gmail alert was resolved in the owner's notification settings.

## 2026-11-28 · Administrator announcements and optional read confirmation

**Model:** GPT-6 (Codex).

The owner approved [Issue #27](https://github.com/AlexBarac7/app-camin/issues/27).
The Administrator publishes from **Notificări** and can attach up to four
optional photos from the camera or gallery. The separate camera control was
also restored in the maintenance report form. Resident accounts receive
the announcement in the app. Subscribed devices receive Web Push titled
**Notificare de la Administrator** with a link to the notice.

Residents can explicitly confirm that they read the announcement. The author
can see the count and individual confirmations under **Anunțuri trimise**.
The inbox's **OK** button continues to mark the message as read. Migration
026 adds announcements, private photo references and confirmation timestamps.
Publication creates recipient notices and push jobs in one transaction and
deduplicates retries of the same submission. The Romanian guide explains the
workflow in a separate section under **Notificări**.

The PostgreSQL regression covers role checks, recipient visibility, private
photos, cleanup after storage failure, concurrent publication retries, push
payload and explicit confirmation. The backend tests, all three PostgreSQL
suites, frontend build, ledger lint and diff check passed. The local inbox
initially failed because the running backend image contained only migrations
001 through 025. The rebuilt image applied migration 026 successfully.
Frontend and backend Compose services were restarted, and the updated
service worker and both camera controls were verified through the frontend.
The owner confirmed that Administrator notifications work in the app.

## 2026-11-28 · Laundry end-of-use reminder and email fallback

**Model:** GPT-6 (Codex).

The owner approved [Issue #14](https://github.com/AlexBarac7/app-camin/issues/14)
and the rules in D-035 and D-036. The laundry worker schedules one in-app
notice 15 minutes before use ends. The usual handover starts after use ends.
For a closing block with use until 20:00, the reminder is due at 19:45.
Cancelled Reservations, early finishes, cycles shorter than 15 minutes and
late bookings are excluded. The notice tells the resident that at most
15 minutes remain and asks them to prepare to free the equipment.

At scheduling time, the worker selects Web Push for registered devices or
email to the account address for residents with zero subscriptions. When the
push provider rejects an expired subscription, the app removes it for future reminders. Migrations
024 and 025 add the reminder and its email job and were applied locally.
Email uses the existing SMTP transport. An explicit temporary SMTP rejection
can be retried while the Reservation is still in use. An ambiguous result is
left closed to avoid a duplicate send.

The first integration runs reproduced a missing reminder and then a missing
email job. The passing regressions cover the handover and closing deadlines,
late and short bookings, cancellation, early finish, repeat worker runs and
channel selection. The backend tests, all three PostgreSQL suites, frontend
build, ledger lint and diff check passed. A Mailpit test produced one email
with the same text as the in-app notice. The owner confirmed a push on a
physical phone with the app closed and an email delivered to a real mailbox.
The Romanian guide explains the timing, delivery channels and exceptions
under Notificări.

## 2026-11-28 · Prevent overlapping bookings when accepting laundry offers

**Model:** GPT-6 (Codex).

The owner asked to resolve the overlap found in the PR #26 review. Both
Live-queue and restoration acceptance check for an overlapping active
Reservation under the equipment lock when saving. If another booking owns
the interval, the offer is withdrawn and acceptance returns HTTP 409.

The PostgreSQL regression simulated a suspension starting between hold
cleanup and the direct booking check, followed by the suspension being
lifted. Both offer types initially returned HTTP 201 after the direct
booking. Both now return HTTP 409, with one active Reservation and one
withdrawn offer in each case. All 20 backend tests, the three PostgreSQL
suites, the frontend build, ledger lint and `git diff --check` passed.
The local backend and the phone HTTPS origin returned HTTP 200.

## 2026-11-28 · Show the reservation holder on operator strike notices

**Model:** GPT-6 (Codex).

The owner approved showing the reservation holder's account email to Admin
and Administrator in the strike notice and the corresponding history row.
D-034 records the rule. Both views read the address from the linked account.
The inbox checks the viewer's current role before returning the address.

The new PostgreSQL assertion first failed because the operator notice had
no holder field. It passed after the change, including checks for both
operator roles, for the resident inbox and for a demoted Administrator.
All 20 backend tests, the three PostgreSQL suites, the frontend build and
ledger validation passed. Local readiness and both frontend modules served
through the phone's HTTPS origin passed. The phone UI check is manual.

## 2026-11-28 · Strike progress and correction notices

**Model:** GPT-6 (Codex).

The owner approved a current strike counter at the top of Notificări and one
in-app notice when an operator corrects a strike. D-033 defines both. The
counter uses the same eligibility and configured window as the suspension
worker. The notice keeps the remaining count at issuance or correction.
Migration 023 adds that snapshot and the correction notice kind. The
correction and notice commit together, and a retry keeps the original notice.

The integration scenario verified the countdown from three, activation,
correction, one notice after a repeated request and expiry at the seven-day
boundary. An earlier booking in the test scenario also generated a strike
and produced two active strikes where the new expiry case expected one. The
fixture now confirms that booking at its start. All 20 backend tests, the
three PostgreSQL suites, the frontend build and ledger validation passed.
Migration 023 was applied locally. The readiness probe and the frontend
served through the phone's HTTPS origin passed the smoke checks. The Saturday
test override remained active. The physical phone check is pending.

## 2026-11-28 · Limit reservation cancellations to the suspension window

**Model:** GPT-6 (Codex).

The owner verified the resident strike notice and attendance confirmation on
the phone, then approved limiting automatic cancellations to the time the
suspension is active. D-032 supersedes D-031. When a new suspension starts,
the backend cancels future Reservations scheduled before the stored expiry.
Reservations scheduled at or after expiry stay valid. Residents can finish
usage already started. Correcting a strike can lift the suspension, and
cancelled Reservations stay in history. The Romanian guide and README now
describe the same policy.

The PostgreSQL regression first reproduced the previous behavior by finding
cancellations at expiry and three days later. After the fix, a Reservation
five minutes before expiry was cancelled, and Reservations at expiry and
later stayed valid. All 20 backend tests, the three PostgreSQL suites, the
frontend build, ledger validation and `git diff --check` passed. Local
readiness and the phone HTTPS origin returned HTTP 200. The one-day Saturday
override remained available for testing. The separate Live-queue overlap
defect from the PR review remains open.

## 2026-11-27 · PR #26 review fixes

**Model:** GPT-6.2-Sol (Codex).

The owner requested the fixes identified in review. The attendance worker
skips locked machines and continues when processing one machine fails.
Migration 021 validates the stored attendance policy and bounds existing
values that exceed the supported range. Reservation and strike operations
use an account lock compatible with notification foreign-key checks.

Suspended accounts are skipped when assigning offers, and their pending
holds are hidden and withdrawn. Acceptance checks the offer deadline again
after acquiring the account lock. A reservation link from the Web Push alert
returns to the same machine, day and Reservation after sign-in and accepts
only an internal reservation path.

The first integration run skipped a machine locked by the concurrent test
request. The test now runs the next worker tick after that request releases
its lock. Existing assertions were preserved. All 20 backend tests, the
three PostgreSQL suites, the frontend build and ledger lint passed. Two
parallel calendar bookings returned HTTP 201 on a disposable PostgreSQL
database. Chromium with a simulated expired session opened the exact
Reservation after sign-in. Applied migration 021 locally and verified HTTP
200 on readiness.

## 2026-11-27 · Attendance and strike correction in the usage guide

**Model:** GPT-6.2-Sol (Codex).

The owner requested two Romanian sections in the existing usage guide.
**Prezența la rezervări** explains confirmation, no-show exceptions, the
default suspension and when strikes stop counting. **Gestionarea
strike-urilor** is visible to Admin and Administrator and explains the in-app
notice, direct Reservation link, correction with a reason and policy settings.
Both sections use the existing guide accordion and icons.

The frontend build and ledger check passed. Chromium verified the sections,
expand and collapse controls, and direct section links at mobile and desktop
widths using simulated sessions for Rezident, Administrator and Admin.

## 2026-11-27 · Excuse attendance blocked by equipment inspection

**Model:** GPT-6.2-Sol (Codex).

The owner confirmed that a resident who cannot confirm because equipment
is under inspection must be excused. The backend now records expired
confirmation windows during inspection and before clearing its timestamps
on a condition change. An excused Reservation stays in the calendar and
creates no strike or operator notice. Restoring service before the deadline
allows confirmation during the remaining time.

The regression test initially found a strike after service returned just
past the deadline. It passed after the correction, together with the
early-restoration case, the PostgreSQL Reservation suite, all 19 backend
tests, the frontend build, Compose configuration validation and ledger lint.
The change uses the existing schema.

## 2026-11-27 · Issue #13 verification after laundry closing

**Model:** GPT-6.2-Sol (Codex).

The owner asked to verify the completed attendance flow after the laundry
closed and audit the outstanding project requirements. All 19 backend tests,
the three PostgreSQL 17 integration suites, the frontend build, Compose
configuration validation and ledger lint passed. The databases were temporary.
With a controlled clock, a 19:55–20:00 Reservation generated no strike, the
exact seven-day and 48-hour boundaries worked, and a released no-show block
went to Live-queue. Chromium at 390 px verified the strike notice, direct
Reservation link, correction form and saving a policy change without a deploy.

An additional inspection test failed with `1 !== 0`. Equipment stayed under
inspection throughout the ten-minute confirmation window and returned to
service before the next worker run. The worker saw it working and issued a
strike to the resident who could not confirm. The audit left product code
untouched. The two new resident Web Push alerts were tested with a simulated
sender. Physical phone delivery remains to be verified for these alerts.

## 2026-11-27 · Laundry attendance and strike notifications

**Model:** GPT-6.2-Sol (Codex).

The owner approved the laundry attendance pilot for
[Issue #13](https://github.com/AlexBarac7/app-camin/issues/13). Residents receive
a reminder ten minutes before start and an alert at the booked time. They can
confirm in the calendar during the first ten minutes. **Începe** confirms an
immediate Live-queue cycle. If an eligible Reservation expires unconfirmed,
the interval is released and one strike is recorded. Usage shorter than ten
minutes is exempt from strikes. Three strikes in seven days suspend new
Reservations for 48 hours by default. Admin and Administrator can correct a
strike with a reason, and correcting a strike that triggered an active
suspension lifts it. The baseline is in commit `42d1e6d`.

An error on the local **Notificări** page exposed that the running database
was still at migration 018. Applied migration 019 and verified HTTP 200 for
the authenticated notification list and unread count. The owner then approved
one in-app notice per Admin and Administrator for each new strike. Migration
020 adds the notice **S-a acordat un strike** with **Mergi la rezervare**, which
opens the exact Reservation and its correction action. The worker writes
these notices with the strike and creates no Web Push deliveries for them.
Applied migration 020 to the local database.

The first operator-notice test found zero notices for three strikes. With
the change in place, all 19 backend tests, all three PostgreSQL integration
suites, the frontend build, Compose configuration validation and the ledger
check passed. Chromium at 390 px verified the link, the correction form and
return to the history. Resident Web Push was tested with a simulated sender.
Issue #14 still covers the reminder before use ends. Issue #15 awaits a
confirmed quota policy.

## 2026-11-27 · Portal navigation, usage guide and access email

**Model:** GPT-6.2-Sol (Codex).

The owner chose bottom navigation with icons and labels on phones and a left
sidebar on desktop. The separate **Ghid de utilizare** opens from **?**. Its
expandable sections provide contextual help for Reservations, Live-queue,
reports and notifications. **Înapoi** restores the source screen, including
the selected equipment and day in the calendar. The inbox now groups
notification cards by date.

The approved access changes are recorded in D-025 through D-027. Migration 017
tracks whether a new account has signed in after invitation activation. On that
first sign-in, the app offers **Consultă ghidul** and **Mergi la resurse**. The
access form distinguishes existing accounts, pending requests, and issued or expired
invitations. An applicant can request a replacement for a lost or expired
link. Admin can reject a pending request, revoke any outstanding activation
link, and retry the rejection email if delivery fails. Migration 018 stores the
rejection and the latest delivery attempt.

**Căminul Meu** is the application and email display name. **Cămin 3** identifies
the current residence in the upper-left header. The owner configured the local
backend to use Gmail SMTP from the Admin account. Gmail accepted SMTP
authentication during setup. The approval, rejection and password-reset
templates were verified separately in isolated Mailpit.

A local sign-in failed because the database still lacked migration 017.
Applying it resolved the schema mismatch. The local backend also applied
migration 018 with its Gmail configuration intact. Backend unit tests, the three
disposable PostgreSQL suites, the frontend build, ledger lint and phone and
desktop Chromium checks passed. [PR #25](https://github.com/AlexBarac7/app-camin/pull/25)
was merged into `main` after GitHub Actions passed.

## 2026-11-27 · Live-queue and early finish

**Model:** GPT-6.2-Sol (Codex).

The owner approved D-024 for washers and dryers. Residents enter a same-day
Live-queue with their cycle duration. The first entrant whose cycle and
handover fit receives an offer of up to five minutes. A holder can finish
any ongoing Reservation early. Inspection pauses the queue and confirmed
faults close affected entries. Q-009 is answered and Q-005 records the pilot
rules alongside its remaining questions.

Migration 016 adds entries, offers and early-finish timestamps. PostgreSQL
serializes queue and calendar writes on the equipment row. An automated job
advances the queue and an authenticated SSE stream refreshes the calendar.
The existing in-app and Web Push delivery paths handle offers.

The initial queue rule tests failed because the rule module was absent.
A later integration run returned `404` instead of `200` for an existing
photo test because the new fixture changed the operator role. Restoring
the role after the fixture fixed the failure with existing assertions intact.
The 17 backend tests, three PostgreSQL 17 suites, frontend build and ledger
check passed. A disposable Compose project applied migration 016 and passed
HTTP and SQL checks. Chromium exercised the full-day panel, two simultaneous
resident views, early finish, offer acceptance and the inbox at desktop and
phone widths.

The owner confirmed that the manual Issue #10 checklist passed on the local
app, including the edge cases, Web Push with the app closed on a physical
phone, and reconnection with both a valid offer and an expired one.

## 2026-11-26 · Notification count on the installed app icon

**Model:** GPT-6.2-Sol (Codex).

The owner requested the unread count on the phone's Home Screen icon. Web Push
now includes the recipient's unread total at delivery. The service worker updates
the icon through the Badging API where available and still shows the push alert.
It uses the authenticated count when available, with the push total as a fallback
if the session or network is unavailable. The open app keeps the icon and its
navigation count in sync when the resident selects **OK**. The icon clears at
zero, when local alerts are disabled, or on sign-out.

The new sender test initially found a payload containing only the notification
ID. The worker simulation initially recorded no badge update. After the change,
the sender, PostgreSQL dispatch and worker simulations passed. Chromium verified
the count moving from 2 to 1 to 0 with a simulated platform badge. Updated the
worker served by the running local frontend and verified that it matched the
source. The owner tested the installed app on a physical phone and confirmed
that the unread count appeared on its Home Screen icon. The README includes
the test procedure and the Android launcher limitation.

## 2026-11-26 · Cămin 3 resident portal design and report navigation

**Model:** GPT-6.2-Sol (Codex).

The owner chose the building-and-tree logo reference and a layout that uses the
laptop width. Recorded the approved tokens and the screen registry in
[DESIGN.md](docs/design/DESIGN.md) and [registry.yaml](docs/design/registry.yaml).
The [DS-008 draft](docs/design/mocks/ds-008-rezervare.html) demonstrates booking
with empty, loading, error, success and long-text states. The initial draft
covered light and dark themes. The owner subsequently chose a light-only portal
with a pale sage sidebar and a cream background. Arial now applies throughout
the application. **Bun venit** and **Autentificare** share a generated illustration
of a campus residence at dusk behind their existing forms.

On laptops, Resurse uses a multi-column layout and the booking calendar places
availability beside the form. On phones, the two panels stack and navigation is
at the bottom. Date selection keeps keyboard focus. The redesign keeps the
existing start and end rules and displays usage and handover separately.
**Contul meu** is the shortcut at the bottom of the desktop sidebar.

The owner asked for **Sesizări** in the navigation for Admin and Administrator.
It opens the existing maintenance queue. Rezident keeps **Sesizările mele** and
the submission and repair confirmation actions. Operators retain report pickup
and resolution. The API rejects new report submissions from operator accounts.
An old personal report URL redirects operators to the maintenance view while
preserving its report anchor. The new integration assertion first received
`201` instead of `403` for an operator submission, and the first browser test
found no **Sesizări** link. Both passed after the change.

The local administrator setup transferred the single owner slot to the address
provided by the owner and left the previous account in the database. Created
the reserved test Admin in local test mode. Verified sign-in and admin access
for both accounts. Password setup messages went to local Mailpit. The database
stores password hashes.

The existing access work was merged into `main` in
[PR #21](https://github.com/AlexBarac7/app-camin/pull/21) after its checks passed.
The explanatory guide remains in the locally ignored `explicatii/` directory.

Before committing `feat/resident-portal-design`, all 15 backend unit tests,
the three PostgreSQL integration suites, the frontend build, Compose validation
and the ledger check passed. Chromium verified the portal and DS-008 at 320,
390, 1280 and 1440 pixels, the access page artwork, navigation for all three
roles, reservation and report actions with mocked API responses, and badge
updates. The running local database reported migrations through 015 applied.

## 2026-11-26 · Password reset by email

**Model:** GPT-6.2-Sol (Codex).

The owner approved D-023. **Am uitat parola** accepts an email address and
gives the same confirmation for any valid address. SMTP sends a link for an
existing account. Migration 015 stores the latest link's hash and its 30-minute
expiry. Completing the reset consumes the link, changes the password and
deletes existing sessions atomically. Login checks the verified password hash
again under an account lock before creating a session. PATTERN-015 records that
practice as a candidate.

The new unit and PostgreSQL authentication tests initially received `404`
instead of `400` and `202` respectively, because the reset routes were absent.
After implementation, all 14 backend unit tests, all three PostgreSQL suites,
the frontend build and the Compose configuration check passed. The PostgreSQL
test checked expiration, concurrent submissions, reuse, a second reset and a
login that had already read the old hash when the reset completed. Chromium
with a private Mailpit and a disposable database verified the generic message,
captured SMTP email, form validation, session revocation, sign-in with the new
password, reuse rejection and a second reset. The ledger check initially
flagged the missing `Why` field in D-023 and passed after it was added.

The migration and mail checks ran on temporary services. The existing Compose
services and their volumes were preserved. No external email was sent.

The existing local backend subsequently returned `500` on a reset request.
Its container still listed migrations only through 014. Copied migration 015
into the running backend and applied it through `npm run migrate`. The local
frontend proxy then returned the expected `202` with an empty body for an
unknown demonstration address. Mailpit returned `200`. The services stayed
running throughout the fix.

## 2026-11-26 · Invitation email and resident activation password

**Model:** GPT-6.2-Sol (Codex).

The owner approved SMTP delivery from **Aprobă și trimite invitația** and an
eight-character minimum on the resident activation screen. The email contains
Romanian plain-text and HTML versions, a button for the activation link and the
48-hour expiry. Migration 014 records the delivery attempt. When SMTP fails,
the request can be retried and replaces the earlier one-time link.

Before implementation the new password assertion found the old message
`Parola trebuie să aibă între 15 și 128 de caractere.` Backend tests, the
three PostgreSQL suites, the frontend build and the knowledge ledger passed
after the change. Integration covered concurrent approval and retry and a
simulated SMTP rejection. Chromium and a disposable Mailpit mailbox exercised
the complete flow from a request through a captured email, rejected seven
characters, and accepted eight characters for activation and sign-in.

Rebuilt the local Compose stack with Mailpit on loopback port 8025, applied
migration 014, and kept the local test mailbox available for the owner.

## 2026-11-26 · Welcome, access requests and account roles

**Model:** GPT-6.2-Sol (Codex).

The owner approved a public email request, Admin approval and manual delivery
of the copied invitation link. The Romanian welcome page places the message
beside the sign-in form on desktop and above it on phones. Migration 013,
D-021 and C-003 record the access flow, current account roles and the local
test exceptions. Admin and Administrator share equipment, report and
reservation-history access. Admin manages invitations and account roles and
can view the technical pages.

The first PostgreSQL run returned 500 for new access requests. The prior
notification constraint required an equipment or report reference. Migration
013 now recognizes access requests as a distinct kind with neither reference.
The auth integration suite passed, including concurrent requests and
approvals, session role changes, test account isolation and Docker-compatible
grant and revoke behavior. Existing unit, migration and reservation checks,
the frontend build, Compose configuration and ledger validation passed.

Chromium verified the welcome layout at 1440, 390 and 320 pixels, the Admin
notice, copying and using the link, and the role change in Contul meu. The
first browser run timed out on the role selector's label. An explicit label
association corrected it and the complete browser flow passed.

## 2026-11-25 · Phone acceptance of optimized photo uploads

**Model:** GPT-6.2-Sol (Codex).

The project owner confirmed that a report with a large photo submitted
quickly from a physical phone. The attachment opened from its thumbnail,
zoom worked, and the close button returned to the report.

## 2026-11-25 · Slower phone report uploads

**Model:** GPT-6.2-Sol (Codex).

The project owner reported an intermittent `Load failed` after submitting
from the phone. The desktop HTTPS route returned in about 40 ms, while
Tailscale pings to the connected iOS device ranged from 703 to 1,429 ms.
The local database had one recent report with a photo. That observation
did not identify which submission produced it.

The form now reads the selected photo before clearing the device picker
and resizes large images before uploading when the browser can decode them.
The server still validates and normalizes every attachment. A synthetic
12-megapixel JPEG fell from 6,198 KiB to 491 KiB in the browser upload test.
The backend runs HEIC decoding in a worker so other requests can progress.
For the test HEIC, a 100 ms timer fired after 1,729 ms before the change
and 100 ms afterwards. Simulated connection loss verified that the form
keeps the draft and asks the resident to check report history before retrying.
The subsequent physical phone check is recorded above.

## 2026-11-25 · Full-screen report photo viewer

**Model:** GPT-6.2-Sol (Codex).

The project owner reported that opening an attachment in a separate tab
made it hard to return on the phone. The report now shows an inline thumbnail.
Tapping it opens a full-screen viewer with zoom controls, pinch and drag
gestures, and a close button. The zoom percentage resets the image to fit
the screen. The close button and Escape return focus to the thumbnail in
the same report. The README describes these controls.

Chromium verified the resident and operator views at 390 and 1280 pixels,
including simulated pinch, panning, closing and focus restoration. The
first desktop check timed out because its test fixture missed the operator
list URL. The corrected browser check, frontend build and ledger check passed.

## 2026-11-25 · Single report photo control

**Model:** GPT-6.2-Sol (Codex).

The project owner found that the phone's upload picker offers both the
camera and gallery. Equipment and general reports now share one
**Încarcă o poză** control. Chromium verified file selection in both forms.

## 2026-11-25 · Maintenance reports and private photos

**Model:** GPT-6.2-Sol (Codex).

**What I asked for** — Complete the approved issue #16 scope. Extend reports
to rooms and shared spaces, assign priority at pickup, and support one
optional camera or gallery photo that stays in the report history.

**What I got** — Migration 012 extends the existing report and notification
tables, keeping the equipment path and the four report states. The room
and shared-space form captures category, location and optional floor.
Operators use the same permission for all reports and choose priority at
pickup. The backend bounds image uploads, re-encodes them as JPEG and strips
metadata. It checks the report author's or operator's current permission
before downloading from private S3-compatible storage. The local Compose
`photos` profile uses SeaweedFS. D-020 and Q-014 record the approved
behaviour and PATTERN-012 records the attachment access practice.

**Checks** — The new integration test first returned `400` instead of
`201` because the pilot only accepted equipment reports. The 13 backend
tests, all three PostgreSQL suites, frontend build and ledger validation
passed after implementation. The existing equipment test fixture now
supplies a pickup priority and keeps its original assertions. Applying
migration 012 to a pilot test database preserved its four equipment reports.

A disposable Compose stack verified upload and download against SeaweedFS.
Chromium at 390 and 1280 pixels exercised gallery upload with a synthetic
HEIC image, the equipment photo field, operator priority, photo retention
after verification and access denial for another resident. The image was
still readable through the signed storage client after restarting SeaweedFS.
A direct anonymous request for the stored object returned `403`. The
camera input was exercised with a file fixture. Native camera capture on a
physical phone remains a manual acceptance check.

## 2026-11-25 · Manual acceptance of laundry reports

**Model:** GPT-6.2-Sol (Codex).

The project owner confirmed that all cases in the manual checklist behaved
as expected. The checklist covered report submission, access permissions,
concurrent actions, restoration and Reservations, optional verification and
checkmark removal, and Web Push with the app closed. The owner did not
specify device models or browser versions.

## 2026-11-25 · Laundry equipment reports

**Model:** GPT-6.2-Sol (Codex).

**What I asked for** — Implement the approved laundry reporting pilot. Any
invited resident can report a washer or dryer. An authorized operator takes
and resolves the report, and the author can optionally verify the repair
after it closes. The equipment mark lasts 48 hours or until a new fault is
reported. Use Web Push for operators on new reports and for the author on
resolution. Defer photos, priority and email fallback.

**What I got** — Migration 011 adds reports, notification links and the
temporary equipment mark. The report form uses the inventory. Residents can
follow their own reports, and operators can take, resolve and explicitly
return equipment to service. The existing restoration offers still apply.
The report author can confirm the repair without changing reservation rights.
D-019 records the approved behaviour in English. PATTERN-011 describes the
equipment revision check as a candidate. Migration 010 separately records
the confirmed condition of dryers 1A and 2A in Laundry Room 2.

**Checks** — The new integration test first returned `404` instead of
`401` because the report route was missing. All 13 backend tests, the three
disposable PostgreSQL suites, the frontend build, ledger validation and the
whitespace check passed. The reservation suite checked report permissions,
concurrent transitions, notification recipients, restoration of equipment
with an unconfirmed status and the verification expiry. Chromium exercised
both roles across 390 and 1280 pixel viewports, including the inbox links and
the equipment mark appearing and clearing. Its first launch failed with
`libnspr4.so: cannot open shared object file`; temporary libraries allowed
the rerun.

Migration 011 was applied to the local Compose database. The first Compose
status command lacked the shell password. The backend watcher also returned
`ERR_MODULE_NOT_FOUND` while the new route was being written. After a
restart, the backend and database were healthy, and the signed-out API
returned `401` through the frontend. The automated tests verified queued
Web Push deliveries. The owner's manual device check is recorded above.

## 2026-11-25 · Issue #9 delivery checks

**Model:** GPT-6.2-Sol (Codex).

The owner confirmed Web Push delivery with the desktop tab closed and verified
that clicking the alert opens the unread notice in the resident account. The
owner also confirmed the flow on iPhone through the installed web app. The
iPhone test first received `403 BadJwtToken` from Apple. Using the test HTTPS
origin as the VAPID subject with the same key pair returned `201`. Development
requests from localhost and the configured HTTPS origin both pass the origin
check for logout. Live-queue requirements are tracked in issue #10.

The 13 backend tests, all three disposable PostgreSQL suites, the frontend
build, ledger validation, and diff whitespace check passed before publication.
Web Push delivery and navigation on a physical Android device remain pending.

## 2026-11-25 · Unread count and acknowledgement

**Model:** GPT-6.2-Sol (Codex).

The resident navigation shows the number of unread notifications. Selecting
**OK** acknowledges one notice and keeps it in the inbox. Migration 009
persists the read timestamp. Existing notices start unread, as approved in D-018.

The new PostgreSQL assertions first failed because the inbox lacked
`readAt`. The reservation suite then passed, including account isolation
and idempotent acknowledgement. All 13 backend tests, the frontend build
and the ledger check passed. Chromium with a simulated server verified
the count changing from 0 to 2 to 1 to 0, with notices kept after reloading.

## 2026-11-25 · Laundry notifications and restoration offers

**Model:** GPT-6.2-Sol (Codex).

Implemented the three reservation notification flows in issue #9. Equipment
shutdown publishes targeted notices. An authorized operator can send one
editable notice per inspection. On restoration, eligible reservations get
five-minute offers that block competing bookings until response or expiry.
Accepted offers create new reservations and preserve the cancelled originals.
Migration 008 adds the inbox, offers and pending Web Push deliveries. D-017
records opt-in Web Push for the pilot. PATTERN-010 records the delivery
transaction as a candidate. Live-queue integration remains open.

All 13 backend tests, the PostgreSQL migrations, authentication and
reservations suites, the frontend build, and the ledger check passed.
The first reservations run exposed an untyped PostgreSQL parameter
(`column "machine_id" is of type integer but expression is of type text`).
The query now types parameters explicitly. The disposable Compose project
applied all eight migrations and verified the tables, frontend assets and
HTTP 401 on the unauthenticated notifications API. Chromium exercised
inspection, shutdown, restoration, acceptance and a simulated service-worker
alert at 390 and 1280 CSS pixels. The upgrade test preserved a preexisting
cancellation and created an offer only after restoration. The temporary
Chromium profile returned `AbortError: Registration failed - permission denied`
and the isolated persistent profile could not complete subscription, so real
desktop delivery was not verified. Android and iPhone verification requires
test devices and a private HTTPS test origin.

## 2026-11-24 · Clear calendar notices after equipment restoration

**Model:** GPT-6.2-Astra (Codex).

The resident calendar shows cancellations for the current fault. Restoration
clears the notices while keeping cancelled bookings and their reason in history.
Migration 007 tracks the shutdown timestamp. For machines already broken at
upgrade, it uses the most recent recorded fault cancellation if one exists.

## 2026-11-24 · Explain retained bookings during equipment inspection

**Model:** GPT-6.2-Astra (Codex).

The resident calendar now explains that a booking affected by inspection is
kept and the equipment can be used after restoration within the reserved usage
time. Chromium checks with simulated reservations at 390 and 1280 pixels
verified the notice on the resident's upcoming booking, its absence on the
original cycle and another resident's booking, and its removal after restoration.
The frontend build passed.

## 2026-11-24 · Local preview of equipment management

**Model:** GPT-6.2-Astra (Codex).

At the owner's request, rebuilt and started the local frontend and backend
against the existing PostgreSQL volume on the equipment-faults branch. Applied
migration 006 after verifying that 001–005 were already applied. Compose
reported healthy backend and database services. The frontend equipment page
returned HTTP 200 and the protected equipment-access API returned HTTP 401
without a session. The services were left running for manual review. At startup
zero accounts held the new equipment permission. Its grant command prompts for
the intended operator's email.

## 2026-11-24 · Laundry equipment faults and manual restoration

**Model:** GPT-6.2-Astra (Codex).

The owner approved the operational part of issue #9, separate equipment
permissions, and updating the migration-history assertion to check 005 followed
by 006. Operators can schedule inspection, stop equipment or restore service.
Fault cancellations keep planned times and the reason. The calendar exposes
these cancellations only to their owner. D-014 records the pilot rules.

The new status test initially reported inspection instead of occupied during the
original cycle. The migration-order test initially found no 006. All ten backend
tests and all three disposable PostgreSQL suites subsequently passed, including
concurrent booking, rollback and repeated shutdown. Compose applied all six
migrations. Chromium exercised navigation, shutdown, resident equipment status
and restoration at 390 and 1280 CSS pixels. Push notifications and Live-queue
remain follow-up work in issue #9.

## 2026-11-23 · Addressed the PR review findings

**Model:** GPT-6 (Codex).

**What I asked for** — Review PR #12 with three read-only specialists and
address the confirmed findings before merge.

**What I got** — Equipment cards refresh at the next known status transition,
on return to the tab and periodically for changes by other residents. The
calendar advances from the server time reported in the response instead of
counting request latency as clock skew. Booking queries receive parsed
timestamps. The two admin pages have distinct document titles, and calendar
navigation announces the selected date through a polite live region.

**Verification** — The new PostgreSQL regression reproduced HTTP 500 before the
fix and passed after it. All backend and PostgreSQL suites, the frontend build
and ledger validation passed. Chromium verified status transitions, refreshing
when the tab becomes visible, cancellation with a delayed response, distinct
admin titles and the calendar live region.

## 2026-11-23 · Laundry reservations and administrative data views

**Model:** GPT-6 (Codex).

**What I asked for** — Implement the approved reservation plan for issue #8,
add read-only administrative views for reservations and database tables, and
extend the closing-time exception so a washer can be used from 16:45 and a
dryer from 15:45 until 20:00 without handover.

**What I got** — Migration `005` adds reservation history. The backend
locks the equipment row before checking overlapping blocks, including handover.
Residents can browse a daily calendar, preview usage and handover, book working
equipment, and cancel their own reservations before they start. A conflict
refreshes the calendar. Other residents see only the occupied interval.
Equipment cards show current occupancy and list the next reservation separately.

The existing service-status authorization also protects `/admin/rezervari`
and `/admin/baza-de-date`. The first page filters reservation history by
equipment, day and status. The second shows paginated equipment, reservation
and migration records with column names and types. Both are read-only.

Q-009 records the pilot calendar and notebook rules. D-011 remains proposed.
D-012 records access to the administrative views, and D-013 records the approved
closing-time thresholds. The decision index regenerates in numeric order. Future
decisions should be grouped by subject in an existing topic file whenever one
applies. Laundry decisions use [laundry-decisions.md](docs/agents/decisions/laundry-decisions.md)
and administrative data decisions use [admin-data.md](docs/agents/decisions/admin-data.md).

**Verification** — Nine backend tests, the migrations, authentication and
reservations suites on disposable PostgreSQL databases, the frontend build,
ledger validation and `git diff --check` passed during implementation. A
disposable Compose stack applied migration `005` and rejected an unauthenticated
calendar request. Chromium at 390 px verified booking, privacy, cancellation,
conflict refresh, closing-time previews, admin filters, keyboard pagination and
resident access denial. PostgreSQL checks covered simultaneous requests,
the handover boundary, cancellation and both closing-time thresholds.
The occupancy transitions were verified through the API using simulated
reservation times. The owner confirmed administrative access denial for the
test resident and reported that the manual checks passed except for the
closing-time case, which led to the approved change. Real-time occupancy
transitions on the card remained untested manually after closing.

**Follow-up** — The push reminder is separate work. The branch changes were
local and uncommitted when this entry was added.

## 2026-11-23 · Laundry reservations, equipment faults, and follow-up issues

**Model:** GPT-6.2-Sol.

**What I asked for** — Record the confirmed drying room schedule, reservation
occupancy and fault handling. Create GitHub issues for later implementation
and complete the model field in every journal entry.

**What I got** — Q-007 records the Monday–Friday, 08:00–20:00 drying schedule.
Q-008 records occupancy at the start of the reserved interval and the need
for a calendar. D-009 records targeted notifications. D-010 and Q-011 record
cancellations, reservation history and removal from the active Live-queue
after a confirmed defect. The implementation and remaining questions are
tracked in [#8](https://github.com/AlexBarac7/app-camin/issues/8),
[#9](https://github.com/AlexBarac7/app-camin/issues/9) and
[#10](https://github.com/AlexBarac7/app-camin/issues/10).

**Verification** — Checked the model fields against Codex session history.
The ledger checker and `git diff --check` passed.

## 2026-11-23 · Resident welcome and protected service status

**Model:** GPT-6.2-Sol.

**What I asked for** — Implement the approved welcome and service status plan on
the inventory branch after the manual inventory review and commit.

**What I got** — The welcome page checks for an existing session and offers
sign-in. The admin status page checks permission before loading the cards.
Migration `004` limits the permission to one account. The local
`service-status:access` command grants or revokes it. Compose uses the same
four-second PostgreSQL probe through an unpublished backend loopback listener.
D-008 and C-002 record the approved behavior.

**Verification** — Seven backend tests, both PostgreSQL integration suites, the
frontend build and the ledger passed. In a disposable Compose stack, the
internal probe returned 503 in 4.05 seconds with PostgreSQL paused and returned
200 after unpause. Chromium at 390 × 844 verified welcome navigation, admin
authorization, access failure while PostgreSQL was stopped, and recovery.
The owner confirmed the expected behavior during manual testing.

## 2026-11-23 · Resident resources and laundry inventory

**Model:** GPT-6.2-Sol.

**Workflow** — Graffino `/build` from the approved plan.

**What I asked for** — Let residents find laundry equipment by its physical
label on a phone and check its location, technical condition and operating hours where known.

**What I got** — Migration `003` adds the 30 pieces of equipment from
[INTERVIEW.md](INTERVIEW.md). Residents land on **Resurse** and can open a room
or **Contul meu**. Room cards keep **Defectă** or **Ocupare necunoscută** visible
and expand to show the technical condition and operating hours where known. Q-007–Q-010
record the operating questions that remain open.

**Verification** — Six backend tests, both PostgreSQL integration suites, the
frontend build and ledger validation passed. The migration was verified on a
fresh database and against existing records. Compose started successfully,
and the health, readiness and unauthorized catalog checks passed. The local
migration was applied and exactly two confirmed demonstrative rows were
removed. The local inventory contains 30 pieces of equipment. Chromium at
390 px verified sign-in, direct links, room navigation, closed card status,
touch and keyboard expansion, and sign-out.

## 2026-11-23 · Residence administrator input and interview summary

**Model:** GPT-6.2-Sol.

**What I asked for** — Review the current implementation and the Graffino
workflow, then summarize the information obtained from discussions with the
residence administrator and the head of the residence.

**What I got** — Added [INTERVIEW.md](INTERVIEW.md) with the laundry inventory,
equipment condition, operating hours, quiet hours, and the current process for
reporting defects. The summary identifies details that remain unspecified.

**What I did with it** — I’ll use the inventory and documented residence rules
to guide the next stages of development.

**Verification** — Backend tests, PostgreSQL integration tests, the frontend
build, and ledger validation passed.
[PR #7](https://github.com/AlexBarac7/app-camin/pull/7) added only
`INTERVIEW.md` and was merged into `main`.

## 2026-11-22 · Read-only laundry catalog

**Model:** GPT-6.2-Sol.

**Workflow** — Graffino `/plan` and `/build`.

**What I asked for** — Build a laundry catalog residents can open from their
account. Record the unresolved management roles and permissions for later
discussion. Document the work and show the changes for review before committing.

**What I got** — On `feat/laundry-catalog`, migration `002` creates an empty
laundry inventory. The protected `GET /api/laundry-machines` endpoint returns
machine names and locations ordered by ID. The Romanian catalog screen links
from the account page and handles loading, an empty list, errors and sign-in
redirection. [D-007](docs/agents/DECISIONS.md#d-007--require-resident-authentication-to-read-the-laundry-catalog)
records resident access. [Q-006](docs/agents/OPEN-QUESTIONS.md#q-006--who-manages-the-laundry-catalog-and-with-what-permissions)
tracks catalog management, and `PATTERN-006` records shared session verification
as a candidate practice.

**What I did with it** — I checked the empty catalog in the browser, then asked
for two demonstrative machines in the local database. I confirmed that the
machines and locations appeared and that opening the page after signing out
redirected to sign-in.

**Verification** — Backend tests, PostgreSQL integration suites, frontend build,
ledger validation and Compose smoke checks passed. Integration covered the empty
catalog, ordering and fields for two machines, and HTTP 401 for absent and expired
sessions. The owner confirmed the manual browser checks.

## 2026-11-21 · Manual cleanup of expired sessions

**Model:** GPT-6.2-Sol.

**Workflow** — Graffino `/build` from the approved cleanup plan.

**What I asked for** — Add and test a manual backend command to remove expired
sessions, then commit, push and verify GitHub Actions before merging.

**What I got** — The `sessions:cleanup` command reuses the PostgreSQL connection
and deletes rows whose expiry is at or before the statement timestamp. It
reports the number deleted, closes the connection and returns a nonzero exit
code on failure. See [local development](docs/DEVELOPMENT.md#clean-up-expired-sessions)
for local and Compose usage.

**What I did with it** — I opened PR #5 after the branch was pushed and merged
it after checking the PR and its CI results.

**Verification** — A disposable PostgreSQL database confirmed that the first
run deletes one expired session, the second deletes zero, and the active session
still authenticates. Backend tests, frontend build, ledger validation and the
Compose smoke check passed. Compose also confirmed exit code 1 on a database
error. Both [GitHub Actions jobs for PR #5](https://github.com/AlexBarac7/app-camin/actions/runs/44950511812)
passed.

## 2026-11-21 · Local resident access by invitation

**Model:** GPT-6.2-Sol.

**Workflow** — Graffino `/build` from the approved invitation plan.

**What I asked for** — Implement and demonstrate local resident access from
a separate branch based on the updated main branch. Document the session
and keep a local explanation before committing.

**What I got** — On `feat/resident-invitations`, the first product migration
adds users, invitations and sessions. The backend can issue and revoke
invitations from the terminal, and the Romanian screens let a resident
activate an account, sign in, see their email and sign out. Invitations
are single-use and expire after 48 hours. Account creation and invitation
consumption share one transaction. Sessions expire after 24 hours.
PostgreSQL stores token digests and scrypt password hashes. The
[development guide](docs/DEVELOPMENT.md#local-resident-access) records the commands and
[D-006](docs/agents/DECISIONS-SUPERSEDED.md#d-006--activate-local-resident-accounts-by-invitation)
records the approved access rules.

**What I did with it** — I ran the flow myself in a separate Compose preview
and confirmed that the observed behavior matched expectations. I asked to
inspect the PostgreSQL tables and authorized a local commit after documentation
and final checks.

**Verification** — Backend tests, frontend build, ledger validation and
`git diff --check` passed. The PostgreSQL 17 integration tests covered the
migration runner, invitation lifecycle, concurrent activation and session
expiry and invalidation. The isolated Compose preview passed the CLI and
API smoke checks. Chrome passed the full flow using the keyboard at 390 px,
including session persistence after reload and redirection after logout.
PostgreSQL listed `users`, `invitations`, `sessions` and `schema_migrations`.

## 2026-11-21 · P20 project brief and PostgreSQL migrations

**Model:** GPT-6.2-Sol.

**Workflow** — Graffino `/plan` and `/build`.

**What I asked for** — Save the original P20 brief in [CONTEXT.md](CONTEXT.md)
and prepare PostgreSQL migrations while waiting for the administrator's inventory
and rules. Plan the migration workflow through a questionnaire and keep the work
on a separate branch from the resident dashboard.

**What I got** — The full P20 brief and a migration runner on
`chore/postgres-migrations`. The runner uses the existing Node.js PostgreSQL
driver. It applies numbered SQL files in order and records the filename and
SHA-256 checksum of each applied migration. Each file and its history entry
commit together. A PostgreSQL advisory lock prevents concurrent applications,
and a separate status command reads the history without changing the database.
The [development guide](docs/DEVELOPMENT.md#postgresql-migrations) documents the Compose commands
and shows how to recover from a failed migration.

**What I did with it** — I chose manual execution through Docker Compose,
one transaction per file, a new migration to correct an already-applied
change, and separate local integration tests. I asked to bring the P20 brief
and migration work together on the same branch. The migration directory is
ready for the first product schema once the pilot rules are confirmed.

**Verification** — The PostgreSQL 17 integration tests passed on a disposable
database, covering read-only status, rollback and retry, checksum mismatch,
and concurrent runs. The five existing backend tests, frontend build, ledger
check, and `git diff --check` passed. Compose services became healthy, both API
health endpoints responded successfully, and `SELECT 1` returned `1`.
A separate preview stack was started for manual testing. Its status command
reported `No migration files.`, as expected with an empty migration directory.

## 2026-11-18 — Project decisions, vocabulary, and local acceptance

**Model:** GPT-6.2-Sol.

### What was asked and done

The owner asked for the approved stack choices and their reasons in Graffino's decision format.
The assistant added three entries to [DECISIONS.md](docs/agents/DECISIONS.md)
and preserved 2026-11-11 as the date of each decision.

The owner also approved [D-004](docs/agents/DECISIONS.md#d-004--keep-local-environment-values-out-of-git).
Git ignores the local `.env` and tracks `.env.example` as a template without secrets.
The assistant verified both rules with `git check-ignore` and `git ls-files`.

The owner started the project glossary in [CONTEXT.md](CONTEXT.md) with
**Reservation** and **Live-queue**. The assistant drafted and refined the
Live-queue definition and recorded `waiting list` as a term to avoid.

### Tests and manual checks

The ledger check, frontend build, and all five backend tests passed.
The owner later confirmed that the local Compose, API, SQL, and browser checks behaved as expected.
This included the database status changing to unavailable after a stop and recovering after restart.

## 2026-11-16 — GitHub Actions workflow

**Model:** GPT-6.2-Sol (default).

### What was asked

Add a GitHub Actions workflow to check the application after every push.

### What was done

1. Added [ci.yml](.github/workflows/ci.yml) in commit `0d2aff2`.
   It runs on every push, on pull requests targeting `main`, and on manual dispatch.
2. Configured a Linux runner with Node.js 22 and Python 3. The job installs both applications
   from their lockfiles, runs the backend tests, builds the frontend, and validates the ledger.
3. Documented the workflow in the [README](README.md#continuous-integration)
   and recorded the CI approach as a candidate in [PATTERNS.md](docs/agents/PATTERNS.md).

### How and why

The workflow reuses the local checks and needs only read access to repository contents.
The backend tests use controlled substitutes for database behavior and a local TCP server.
The frontend check compiles production assets. Compose integration, real PostgreSQL connectivity,
and browser behavior are covered by separate local checks.

### Commands and outcomes

Both `npm ci` runs, all five backend tests, the Vite 7.3.8 production build,
the ledger checker (including `--fix`), and `git diff --check` passed locally.
The initial sandbox runs reported `EAI_AGAIN registry.npmjs.org` during
dependency installation and `ERR_TEST_FAILURE` during backend tests.
The reruns passed with network and local socket access.

PostgreSQL was healthy while the backend was unhealthy. The database logs
showed a password authentication failure, and manual verification confirmed
recovery after the password was corrected. The API, SQL, and full acceptance
checks were skipped in this run. A supplied screenshot showed the status page
during the outage. Automated browser, keyboard, and viewport checks were skipped.

### GitHub Actions results

All CI checks passed on GitHub Actions.

## 2026-11-11 — Project setup and implementation proposal

**Model:** GPT-6.2-Sol (default).

### What was asked

Initialize the project, choose the stack with the owner, and provide an implementation proposal.

### What was done

1. Set up the base Graffino workflow and knowledge ledger.
2. Selected React, Tailwind CSS, and Vite for the frontend. Selected Node.js,
   Express, REST, and PostgreSQL for the backend. Selected Docker and Compose for local development.
3. Delivered an implementation proposal covering the technical foundation and the order of future product work.
   The [original README roadmap](https://github.com/AlexBarac7/app-camin/blob/a63130c/README.md#indicative-roadmap)
   records the project's staged approach.
4. Implemented the foundation with separate frontend and backend directories, a status page, liveness
   and readiness endpoints, and a local PostgreSQL service. Git dates the foundation commit
   `a63130c` to 2026-11-12.

### Why and files touched

The owner chose approachable frontend tools and wanted to learn the recommended backend technologies.
Docker and Compose came from the project requirements.
The approved stack decisions use the owner's date of 2026-11-11 in
[DECISIONS.md](docs/agents/DECISIONS.md). The implementation lives in
[frontend/](frontend/), [backend/](backend/), and [compose.yaml](compose.yaml).
The [health API contract](docs/agents/CONTRACTS.md#c-001--technical-health-api) records the approved behavior.

### Tests and manual checks

On 2026-11-12, all five backend tests passed, including the silent TCP peer
test at approximately 4.01 seconds. The Vite 7.3.8 production build, ledger
check, and `git diff --check` passed. Existing test assertions were preserved.

Both Docker images built with `npm ci`, and all three services started in an
isolated `app-camin-qa` project with a temporary in-memory PostgreSQL database
and a process-local password. The containers and network were removed after
the run. The development database was left intact. The frontend served
compiled JSX, the backend liveness endpoint responded, and the Vite API
proxy worked. `SELECT 1` returned one row. Readiness returned 503 in 4.01
seconds with PostgreSQL paused and recovered after unpause and restart.

Initial sandbox checks reported `getaddrinfo EAI_AGAIN registry.npmjs.org`
and `ERR_TEST_FAILURE`. Dependency installation and tests passed on rerun
with network and local socket access. A diagnostic command reported
`node: bad option: --test-isolation=none`. Compose validation reported
`required variable POSTGRES_PASSWORD is missing a value` before the shell
password was supplied and passed afterward.

The initial run skipped browser rendering, keyboard, viewport, and screenshot
checks because browser automation was unavailable. The owner later confirmed
that the manual acceptance checks passed.

### Next steps

The roadmap puts interviews and confirmation of business rules before product implementation.
