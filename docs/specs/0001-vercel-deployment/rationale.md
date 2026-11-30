# Vercel deployment rationale

The original pilot rationale below is retained for awareness only. D-048 supersedes its separate production environment and continuous worker assumptions for the university demonstration.

## Context

The residence pilot needs a stable HTTPS address for sign in, Reservations, Live-queue, photo reports, invitations, and Web Push. The local server runs the API and job loops in one process. The pilot needs those jobs to run even when no browser is open.

The owner confirmed a noncommercial pilot with no new recurring spend. Rehearsal must use separate resources and test data. Production starts with approved inventory and the first Admin.

## Options considered

### Free services and an existing worker host

Vercel Hobby serves website and API. Two Supabase Free projects cover database and storage, and an existing Linux host runs the worker. Resend Free provides authenticated SMTP. This preserves scheduling and existing photo sizes within the provider allowances. The operator owns host uptime, backup recovery, and usage review. (basis: [Vercel Hobby terms](https://vercel.com/legal/terms), [Supabase pricing](https://supabase.com/pricing), [Resend pricing](https://resend.com/pricing).)

### Managed worker, Neon and Amazon S3

Render manages the worker and Neon provides PostgreSQL. S3 offers a private storage endpoint. This removes dependence on an existing machine, but Render has no free background worker. At 0.25 CU a continuously active Neon database would consume about 180 CU hours in 30 days, beyond its 100 CU hour free allowance. The current two second polling keeps the database active. S3 usage can incur charges outside the applicable account allowance. (basis: [Render free instances](https://render.com/docs/free), [Neon pricing](https://neon.com/pricing), [Amazon S3 pricing](https://aws.amazon.com/s3/pricing/), [worker code](../../../backend/src/modules/laundry/live-queue.js).)

### Free rehearsal with an on demand worker

The operator starts the worker only during rehearsals. This is inexpensive and can demonstrate a complete flow under controlled conditions. It cannot reliably deliver unsupervised reminders and Live-queue offers during the resident pilot. (basis: the [pilot scope](../../scope/scope.md) and existing worker code.)

## Rationale

An existing worker host supports the current scheduling cadence. Supabase Free has no quoted monthly database compute hour cap on its pricing page. Each project has 500 MB of database size, 1 GB of file storage and 5 GB of uncached egress. Free projects can pause after a week of inactivity and lack automatic backups. Check these limits, alongside the Vercel project usage and Resend allowances, before opening production. Use distinct projects for two independent environments. Resend Free allows up to 100 emails per day and 3,000 per month. Invitations, scheduled notices and repeated rehearsal runs share the sender account allowance. (basis: Supabase pricing, Resend pricing and the owner confirmed budget constraint.)

Vercel Services lets the React and Express roots share one public origin and release. A conventional project with a root Node function is the runner up if the beta routing fails the rehearsal, because it would need extra packaging to trace both subprojects and preserve the Express path. The function gateway defaults to a 4.5 MB request body limit, below the existing per file and aggregate limits. Native Storage signed uploads keep photo bytes out of that gateway, and PostgreSQL records the authorized author and prevents two submissions from consuming the same grant. Existing image decoding still runs before publishing. (basis: [Vercel Services routing](https://vercel.com/kb/guide/vercel-services), [Vercel Functions limits](https://vercel.com/docs/functions/limitations), [Supabase standard uploads](https://supabase.com/docs/guides/storage/uploads/standard-uploads), [signed upload URL lifetime](https://supabase.com/docs/reference/javascript/storage-from-createsigneduploadurl), [Storage upload limits](https://supabase.com/docs/guides/storage/uploads/file-limits).)

Migrations use a PostgreSQL advisory lock held for the connection. The web application can use the transaction pooler, while migration commands need a direct or session connection that preserves the lock. The manual release gives the operator one point to verify the commit, database target and worker before the production domain switches. (basis: [migration runner](../../../backend/src/migrations.js), [Supabase PostgreSQL connections](https://supabase.com/docs/guides/database/connecting-to-postgres), [Vercel deploy](https://vercel.com/docs/cli/deploy), [Vercel promote](https://vercel.com/docs/cli/promote).)

## References

- Repository commitments are recorded in the [pilot scope](../../scope/scope.md), [Q-004](../../agents/OPEN-QUESTIONS.md#q-004--what-is-the-repository-remote-and-release-process), [D-046](../../agents/DECISIONS.md#d-046--apply-versioned-postgresql-migrations-at-local-compose-startup), and [C-008](../../agents/contracts/application-rest.md#c-008--application-rest-api-with-staged-production-photo-uploads).
- Vercel describes its [Services configuration](https://vercel.com/docs/services), [function regions](https://vercel.com/docs/functions/configuring-functions/region), and [SMTP egress](https://vercel.com/kb/guide/serverless-functions-and-smtp).
- Supabase describes its [specific regions](https://supabase.com/docs/guides/platform/regions), [SSL enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement), [Data API controls](https://supabase.com/docs/guides/api/securing-your-api), and [S3 compatibility](https://supabase.com/docs/guides/storage/s3/compatibility).
- Resend describes [SMTP configuration](https://resend.com/docs/send-with-smtp) for an existing mail transport.
