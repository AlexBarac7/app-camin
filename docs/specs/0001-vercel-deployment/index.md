# 0001. Vercel deployment

**Date**: 2026-11-30  
**Status**: In Progress

University demonstration scope confirmed on 2026-11-30 in [D-048](../../agents/DECISIONS.md#d-048--use-one-university-demonstration-environment), superseding D-047.

## Summary

Vercel serves the university demonstration website and API. One Supabase project stores synthetic application data and private photos. Run the worker during demonstrations for scheduled jobs and delivery.

## Requirements

- **AC-1**. On the demonstration HTTPS origin, a resident can sign in, open a bookmarked page directly, and make a Reservation. The API uses the same origin as the browser and continues to enforce session and role checks.
- **AC-2**. Two browser sessions can observe a Live-queue update. A stream reconnects after the existing 20 second cycle, receives the latest snapshot, and stops disclosing snapshots when the session is no longer valid.
- **AC-3**. The separate worker advances a scheduled Reservation job and delivers a notification. Verify Web Push on a registered physical device and email fallback for a test resident without a registered device. API requests and deploys do not start worker timers.
- **AC-4**. A resident can attach one valid photo and an Administrator can attach four, up to 10 MiB each. Only the existing authorized readers can view the processed JPEGs. Invalid, oversized, foreign, expired and previously attached uploads cannot become new attachments.
- **AC-5**. The demonstration uses synthetic data and an explicitly created first Admin. The operator can repeat the setup for a verified commit.
- **AC-6**. An operator can identify the active application and worker versions, check authenticated readiness within the existing four second database deadline, and detect a stalled worker or exhausted provider allowance. The design uses free provider plans and existing equipment.

## Decision

Use one Vercel Hobby Services project. Serve the Vite app at the root and the Express API under `/api`. Use one Supabase Free project in Frankfurt for PostgreSQL 17 and private Storage. Run the existing worker manually during demonstrations. Use Resend Free over authenticated SMTP for email. Deploy only with owner authorization. (basis: the [pilot scope](../../scope/scope.md), [Vercel Services](https://vercel.com/docs/services), [Supabase pricing](https://supabase.com/pricing), and [Resend SMTP](https://resend.com/docs/send-with-smtp).)

**Implementation skills**. [Vercel CLI](../../../.agents/skills/vercel-cli/SKILL.md) from `vercel/vercel`, [Supabase](../../../.agents/skills/supabase/SKILL.md) and [Supabase Postgres guidance](../../../.agents/skills/supabase-postgres-best-practices/SKILL.md) from `supabase/agent-skills`, and [Docker Compose patterns](../../../.agents/skills/docker-compose-patterns/SKILL.md) from `docker/skills`.

## Feature design

### Application and worker

- Use Node.js 22 in the Vercel API and the worker, matching CI. In the root Vercel configuration, set the frontend service to `frontend/` and the Express service to `backend/`. Route `/api` and descendants to Express before the frontend route. If a browser page has no static file, serve the Vite entry page. Keep assets and the service worker served as files. Preserve the original Express path and the API's own errors and cache headers.
- Expose an Express application entry point that initializes dependencies without listening on ports or starting timers. Reuse its dependency setup with the existing local server and give the worker its own entry point. Keep the local Compose service and its unpublished readiness listener on port `3001`.
- Keep the existing Live-queue snapshot, session refresh and reconnect behavior. Verify streaming through the deployed domain during the demonstration. The first snapshot must arrive while the connection is open, and later snapshots must remain readable on reconnect without caching.
- The worker runs the existing queue, Web Push, laundry email and access request email loops. Give the standalone worker an explicit lifetime because the existing timers are unreferenced and do not keep Node alive. Use one container with restart enabled and no inbound port. Record each enabled job loop's last successful pass in container local state. A successful empty poll counts. Report Docker health as unhealthy if an enabled loop has gone 60 seconds without a successful pass, with a 60 second initial allowance. The operator checks Docker health during the demonstration and restarts a stalled process when safe. On termination, stop polling, allow up to 30 seconds to finish work already in progress, and close PostgreSQL. The laundry email worker follows [D-049](../../agents/decisions/laundry-decisions.md#d-049--recover-laundry-notification-delivery-after-push-rejection-and-worker-interruption). An email interrupted after the worker marks SMTP as started may be lost when its delivery outcome is unknown. Verify the provider's result before taking any manual recovery action.
- Attach the Vercel API to the Supabase transaction pooler with a small per process pool. Use a persistent session connection for the worker and a direct connection for migrations and backups, or the session pooler on IPv4 after proving that two clients cannot both acquire the migration lock. Enforce TLS and verify the hostname and certificate. Confirm the readiness deadline and the server statement timeout through the actual endpoints. Turn off the Supabase Data API. That leaves Express as the browser's database access boundary.

### Temporary photos

A new `photo_upload_grants` table records one grant per file. The UUID `id` is its primary key and defines the staging object key. Each row has a required `author_id` foreign key to `users.id`, a required `purpose` of `report` or `announcement`, and required `created_at`, `expires_at`, and `cleanup_after` timestamps. Nullable `report_id` and `announcement_photo_id` reference their respective records and are individually unique. A constraint permits at most one attachment and requires it to match the purpose. Index author and cleanup lookups.

1. Express authorizes the request, saves the grant, and obtains a signed upload URL from the native Supabase Storage API. The browser sends the file directly to the private staging bucket. The URL grants upload to one opaque key with overwrite disabled. Limit the staging bucket to 10 MiB per object. Allow up to eight outstanding grants per author, counting rows until cleanup. Serialize the count and grant creation on the author row.
2. Express accepts a grant for 15 minutes from issuance. The Storage URL itself lasts two hours. The worker removes an uploaded original once its grant is at least two hours and fifteen minutes old, including originals that were attached. It locks the due grant during deletion and removes the row only after successful deletion or a confirmed missing object. A failed or ambiguous deletion leaves the row eligible for the next cleanup pass. Process due grants fairly so failures cannot starve later rows. Run the cleanup every five minutes in bounded batches. The worker checks scheduling frequently enough to satisfy its 60 second health deadline; an overdue or failed cleanup does not count as a successful pass. Keep originals and processed JPEGs in separate private buckets.
3. For submission, resolve the key from the grant and stream the original with a 10 MiB ceiling. Decode and resize it with the existing checks, including HEIC support. Store the resulting JPEG under a unique key that contains the grant UUID and a new object UUID. Inside the existing submission transaction, lock grant rows in UUID order, recheck ownership, purpose and expiry against the current database clock, and associate each grant with the newly created record. Write the report or announcement and enqueue its notices in the same transaction as the association. Process announcement photos one at a time while preserving their submitted order. Once referenced, a processed key and its bytes are immutable.
4. On a retry with the same announcement request ID, return the original announcement result. On a retry with a report grant already attached by that author, return a conflict and prompt the browser to check its report list before sending again. If commit outcome is unknown, leave the object for reconciliation. A separate connection can miss an attachment that is still committing. For a grant based object at least 24 hours old, lock any corresponding grant row before checking references in a fresh statement under Read Committed isolation. Delete the object only when the grant is absent or expired and neither attachment table references the key. Skip an object if a lock, lookup or storage operation fails and retry on a later pass. Apply the same rule against immediate deletion on uncertain commit to the legacy multipart path.
5. A signed upload started before its URL expires can finish after the grant and original were cleaned up. Every five minutes, also scan the private staging bucket in bounded, paginated batches. Use continuation tokens, rather than offsets that shift when objects are deleted. For an original whose current storage modification time is at least two hours and fifteen minutes old, acquire a transaction scoped PostgreSQL advisory lock derived from its UUID key, then check for a grant in a fresh Read Committed statement on that connection. Delete it only if no grant exists, holding the lock through deletion. Grant creation takes the same lock before inserting that UUID. Skip and retry on a failed lock, lookup, listing or deletion. Advance past a failed object and retry it on the next full scan; retain the cursor on listing failure. Store scan progress for the running worker so large buckets are fully covered. An unrecognized key or an object without a valid modification time is left for operator investigation. The owner approved this addition on 2026-11-30. (basis: [Supabase upload expiry](https://supabase.com/docs/guides/storage/uploads/faq).)

### API surface

The [application REST contract](../../agents/contracts/application-rest.md#c-008--application-rest-api-with-staged-production-photo-uploads) defines the grant and attachment interface. The [API guide](../../../API.md) documents routes already implemented.

The browser uses PUT to send raw bytes to the signed Storage URL. The provider response determines whether the browser can submit the grant ID to Express. Stream JPEGs only after the existing authorization checks and verify complete, decodable downloads through Vercel. Keep signing URLs and provider keys out of logs and cached responses.

### Value sourcing

| Action | Values and sources |
| --- | --- |
| Sign in and book | The canonical origin comes from the release configuration. Account, session, equipment, time window and booking result come from the existing Express and PostgreSQL paths. |
| Reconnect and deliver | Live-queue snapshots, due times, reminder state, subscription selection and email fallback come from the existing PostgreSQL records and rules. Links use the configured origin. |
| Issue or attach a grant | The session gives the author and role. The request gives the purpose and UUID references. Express creates the UUID, uses the database clock for expiry, and obtains the signed URL from Storage. The existing decoders produce JPEG bytes. PostgreSQL returns the report or announcement ID. |
| Clean up a grant | The database clock and grant expiry govern attachment and deletion. Storage supplies processed object age. The grant UUID in the object key and the report and announcement photo records determine whether the object can be deleted. |
| Build and deploy | The version is the authorized Git commit SHA. The operator supplies the Vercel HTTPS origin, provider project IDs, test recipient addresses and credentials. Use synthetic data. |
| Check health and cost | `GET /api/ready` probes PostgreSQL under [C-003](../../agents/CONTRACTS.md#c-003--admin-service-status-and-internal-readiness). The operator signs in with the demonstration Admin. API and worker logs identify the commit. Docker health uses each enabled job loop's last successful pass. Provider dashboards give usage and allowance. |

### Security and configuration

| Location | Configuration |
| --- | --- |
| Vercel projects | Choose Frankfurt for the Node function. Set `APP_ORIGIN` to the exact Vercel HTTPS origin. Use an explicit secure production session cookie and the existing origin allowlist for writes. Set database access, storage credentials and SMTP as server values. Supply only the VAPID public key to the API. |
| Database connections | Reuse `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and `PGPASSWORD`. Add `PGSSLROOTCERT` for the CA certificate used by hosted connections and require it for deployed operations. Use a migration owner for schema changes and separate runtime credentials without schema ownership for the API and worker. Reserve enough connections for all three. |
| Storage | Reuse `PHOTO_S3_ENDPOINT`, `PHOTO_S3_BUCKET`, `PHOTO_S3_REGION`, `PHOTO_S3_ACCESS_KEY` and `PHOTO_S3_SECRET_KEY` for processed photos. Set `PHOTO_STAGING_BUCKET` for temporary originals and `SUPABASE_URL` and `SUPABASE_STORAGE_SECRET_KEY` for URL signing on the API. The worker gets server credentials for cleanup and never issues URLs. Keep both buckets private. The browser gets only the scoped upload URL. |
| Worker and email | Supply `APP_ORIGIN`, environment database and storage settings, `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and the existing `SMTP_*` settings. Use the verified Resend sender over TLS on port `465` for test accounts. Send only to operator controlled test addresses. |
| Release identity | Supply `APP_RELEASE_SHA` from the verified source commit to the deployed API and worker. Record the same SHA with the Vercel deployment IDs and the worker image ID. |

Operator access to provider accounts and a computer that can run the worker are setup inputs. Use synthetic data only. Keep account data, hashes, personal details and signed links out of logs, release evidence and repository files.

### Demonstration setup

Follow [the demonstration guide](../../RELEASE.md) with synthetic data. Use the existing worker while demonstrating scheduled jobs. Jobs do not run while the worker is stopped; time sensitive notices may expire. Deployment requires owner authorization. No separate production environment, continuous worker operation or production recovery rehearsal is required.

### Critical test scenarios

- **AC-1, AC-2**. Test direct links, auth denial, role restrictions and two browser sessions across a forced stream reconnect.
- **AC-3**. Stop and restart the worker with a due job in PostgreSQL. Verify the scheduled state change, a physical device delivery, and fallback on a second account.
- **AC-4**. Exercise a resident photo over 4.5 MB, four valid announcement photos, HEIC, expiration, foreign and duplicate IDs, concurrent finalization, an uncertain commit followed by cleanup, an original that arrives after grant cleanup, invalid data and provider failure. Read back the processed JPEGs through Vercel.
- **AC-5**. Verify that only synthetic demonstration data is used and that the setup can be repeated.
- **AC-6**. Exercise database unavailability, worker termination and a stalled loop. Verify that an empty poll counts as success and that the health check flags a stalled loop after 60 seconds. Confirm logs and provider dashboards distinguish worker failure from provider rejection or exhausted quota.

## Build plan

1. Prove one flow from the demonstration origin through an Express API with no timers, the managed database and the dedicated worker. Sign in, make a Reservation and observe a scheduled notice. Verifies **AC-1**, **AC-3**, **AC-5**.
2. Exercise Live-queue through the same route, confirm TLS and pool behavior, and prove Web Push and SMTP on the demonstration origin. Add worker start, stop and success evidence. Verifies **AC-2**, **AC-3**, **AC-6**.
3. Add one migration for upload grants. Implement and verify the signed upload, attachment and cleanup path for reports and announcements. Update the API guide when the approved contract is implemented. Verifies **AC-4**, **AC-6**.
4. Prepare the demonstration guide. Verify local Compose and PostgreSQL tests as well as hosted flows after deployment authorization. Verifies **AC-1** through **AC-6**.

## Consequences

- The deployment uses no new paid subscriptions. A computer and network connection are needed to run the worker. Free quotas limit availability.
- One host is responsible for worker uptime. If it goes offline, the API can still serve requests, while scheduled jobs and email wait or expire according to the existing application rules.
- Vercel Services is in beta. Verify routing, Express and its native image dependencies in the first HTTPS demonstration.
- The demonstration is not intended to store real resident data or provide production availability.

## Follow-up

Confirm provider access and the worker setup during the authorized demonstration.

Optional agent access can inspect Vercel deployments and logs through the [Vercel MCP server](https://vercel.com/docs/agent-resources/vercel-mcp/tools). Scope the [Supabase MCP server](https://supabase.com/docs/guides/ai-tools/mcp) to the demonstration project and use read only mode except for the initial migrations. The owner approved temporary write access on 2026-11-30 to apply the existing migration files with their checksums recorded, then verify the schema and restore read only mode. Use the provider dashboard or release CLI for the remaining manual process.

During repository guidance reconciliation, link D-047 and the installed implementation skills from the root agent guide.

## Rationale

See [rationale](rationale.md) for the options, operating limits and sources.
