# University demonstration setup

This guide supports one Vercel project and one Supabase project with synthetic data, as described in [D-048](agents/DECISIONS.md#d-048--use-one-university-demonstration-environment). Deployment requires the owner's authorization. This is not a production release procedure.

## Before the demonstration

1. Use a clean commit with passing checks. Use the existing Vercel Hobby project and Supabase Free project. Keep the Supabase Data API disabled and use separate private staging and processed photo buckets. Set a 10 MiB object limit on the staging bucket.
2. Configure the Vercel project for Node.js 22 and Frankfurt. Use its HTTPS origin as `APP_ORIGIN`. Supply server settings through Vercel project environment variables, not files committed to Git. The API needs `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, `PGSSLROOTCERT`, `PHOTO_S3_ENDPOINT`, `PHOTO_S3_BUCKET`, `PHOTO_S3_REGION`, `PHOTO_S3_ACCESS_KEY`, `PHOTO_S3_SECRET_KEY`, `PHOTO_STAGING_BUCKET`, `SUPABASE_URL`, `SUPABASE_STORAGE_SECRET_KEY`, `VAPID_PUBLIC_KEY`, `APP_RELEASE_SHA` and the existing `SMTP_*` settings. Set `NODE_ENV=production`. Use the transaction pooler for the API and a trusted CA certificate for TLS.
3. Configure a sender, test recipient addresses under your control and a Web Push key pair. Use synthetic accounts and data only. Apply migrations with migration owner credentials using a direct connection, or a session pooler after verifying the advisory lock. Use `npm --prefix backend run migrate`, then `npm --prefix backend run migrate:status`. The owner also approved temporary project scoped Supabase MCP write access for the initial migrations, with the original files and checksums recorded and the resulting schema verified; restore read only mode afterward. Set up the first Admin with `npm --prefix backend run admin:setup`; enter credentials privately.
4. After deployment authorization, deploy the verified commit and check the same origin, sign in, direct links, Reservations, Live-queue, staged photo upload and authorized download. Vercel Services routing and native image processing still need a hosted check.

## Start scheduled jobs

The worker is a separate process that runs only while you need it. It checks Reservations, Live-queue, push and email deliveries approximately every two seconds, and checks photo cleanup every five minutes. Jobs do not run while it is stopped; time sensitive messages and offers may expire.

On a computer with Docker and access to the demonstration database, export the settings listed in `compose.worker.yaml` in your shell. Set `WORKER_PG_CA_FILE` to the path of the database CA certificate on that computer. The worker also needs all `VAPID_*` values, `SMTP_*` values, database and photo storage settings, the deployed `APP_ORIGIN`, and the full commit SHA in `APP_RELEASE_SHA`. It does not need the URL signing secret. Do not put credentials into the repository or print resolved Compose configuration. Set `SMTP_SECURITY=tls` and `SMTP_PORT=465` for Resend.

```bash
docker compose -f compose.worker.yaml up --build -d
docker compose -f compose.worker.yaml ps
```

Check that the container becomes healthy, then create a Reservation and verify a scheduled state change and a notification. Test email fallback with an operator controlled address and Web Push on a registered physical device if required for your demonstration. The worker's health check requires all enabled loops to report success; an empty poll counts. Stop it after the demonstration:

```bash
docker compose -f compose.worker.yaml stop
```

The worker may also run directly with Node.js 22 using `node backend/src/worker.js` and equivalent environment variables. In that case `PGSSLROOTCERT` points to the CA certificate file. The standalone worker requires push, email, storage and release identity settings in production mode.

## Limits

The free Vercel cron schedule is too infrequent for the app's short Reservation and queue intervals. Supabase Cron could call a new authenticated endpoint, but that would require additional endpoint, credential and database scheduler configuration. This guide instead uses the existing worker, with no additional paid service. Free provider limits and inactivity pauses can affect a demonstration, so check project status before presenting.
