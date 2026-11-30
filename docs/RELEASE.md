# Pilot release and recovery

This runbook describes the approved manual release in [spec 0001](specs/0001-vercel-deployment/index.md). It is a rehearsal procedure until it has been exercised against the isolated rehearsal environment. Production deployment, domain promotion, and data restoration each require the owner's authorization.

## Prerequisites

Use one Vercel Hobby Services project and one Supabase Free project per environment. Choose Frankfurt for the database and API function. Use separate private staging and processed photo buckets, with a 10 MiB per object staging limit. Disable the Supabase Data API. Use an existing Linux Docker host for one worker per environment. Configure a verified Resend sender with authenticated TLS on port 465. Confirm the residence's data handling requirements before putting real resident data into the system.

Keep rehearsal and production projects, domains, credentials, databases, buckets and worker processes separate. Rehearsal uses synthetic accounts and sends email only to operator controlled addresses. Confirm provider allowances, backups, host access, DNS control and the approved inventory before a release. Do not put credentials, resident data, signed URLs or resolved Compose configuration in release notes or logs.

Select a clean source commit with passing CI. Confirm the worker host checkout is the same commit before building. Record its full SHA as `APP_RELEASE_SHA` for the API and worker. Configure the canonical HTTPS origin in `APP_ORIGIN`. Provide the database values `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and `PGPASSWORD`, the CA certificate in `PGSSLROOTCERT`, and the `PHOTO_S3_*` variables for processed photos. Set `PHOTO_STAGING_BUCKET`, `SUPABASE_URL` and `SUPABASE_STORAGE_SECRET_KEY` for the API. Supply `VAPID_PUBLIC_KEY` to the API. Supply all three `VAPID_*` values and the existing `SMTP_*` values to the worker. Keep the production VAPID pair stable. Set `SMTP_SECURITY=tls` and `SMTP_PORT=465`. The API also needs SMTP configuration for account mail. Set `NODE_ENV=production`.

Use the transaction pooler for the API, a persistent session connection for the worker, and a direct connection for migrations and backups. If using the session pooler over IPv4 for migrations, first demonstrate with two clients that only one obtains the migration advisory lock. Use separate runtime and migration credentials, and reserve enough database connections for all processes. Supply a trusted CA certificate as the `PGSSLROOTCERT` environment value for Vercel; on the worker mount its certificate file with `WORKER_PG_CA_FILE`. Configure production write origins only for the canonical domain. Keep production promotion manual.

## Rehearsal

1. Build the selected commit in the rehearsal Vercel project. Record its deployment ID and SHA. Apply migrations once with the rehearsal migration owner, then start the rehearsal worker from the same SHA. A release operator must authorize each deployment.
2. Verify the domain, direct browser links, sign in, role checks and a Reservation. Use two sessions to check Live-queue snapshots and reconnection. Verify API and worker release identities, authenticated readiness within four seconds, worker Docker health, a scheduled transition, email fallback, and Web Push on a registered physical device.
3. Exercise staged uploads, including a photo over 4.5 MB, four announcement photos, HEIC, invalid, foreign, expired and reused grants. Confirm authorized JPEG downloads, retry behavior, and cleanup after a late upload. Test database unavailability and a stalled worker loop. Record results without resident data or signed URLs.
4. Rehearse the backup and isolated restore described below using synthetic data. Confirm the restored database references objects present in the restored photo bucket. Verify the configured initial inventory against the approved source.

## Consistent backup

For an existing pilot, use a read only direct or proven session connection and an owner approved encrypted backup location outside the checkout. The commands below require `psql`, `pg_dump`, `gpg`, the AWS CLI configured for the processed photo bucket, and shell variables `BACKUP_DIR`, `BACKUP_RECIPIENT`, `PHOTO_S3_ENDPOINT` and `PHOTO_S3_BUCKET`. The encryption recipient must already be available in the operator's keyring. Export database and storage credentials in the shell; do not put them in the commands, source tree, terminal transcript or release record. Use a restricted backup directory and check free space.

In one terminal, keep this transaction open until both the dump and manifest have finished:

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot();
```

Copy the returned snapshot identifier into the shell variable `CAMIN_BACKUP_SNAPSHOT` in a second terminal. The identifier is valid only while the first transaction stays open. Create the directory and export the public schema and its data using that snapshot:

```bash
set -e -o pipefail
mkdir "$BACKUP_DIR"
mkdir "$BACKUP_DIR/photos"
pg_dump --format=custom --schema=public --snapshot="$CAMIN_BACKUP_SNAPSHOT" | \
  gpg --batch --yes --encrypt --recipient "$BACKUP_RECIPIENT" > "$BACKUP_DIR/database.dump.gpg"
```

Use the same snapshot to create the encrypted manifest. The `-qAt` flags keep command status text out of the manifest.

```bash
psql -qAt -v ON_ERROR_STOP=1 -v snapshot="$CAMIN_BACKUP_SNAPSHOT" <<'SQL' | \
  gpg --batch --yes --encrypt --recipient "$BACKUP_RECIPIENT" > "$BACKUP_DIR/photo-keys.txt.gpg"
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET TRANSACTION SNAPSHOT :'snapshot';
COPY (SELECT photo_key FROM laundry_reports WHERE photo_key IS NOT NULL
      UNION SELECT photo_key FROM admin_announcement_photos) TO STDOUT;
COMMIT;
SQL
```

Keep the exporting transaction open while the dump and manifest commands run. If either fails, discard the incomplete encrypted output and restart the backup with a new snapshot. After both succeed, commit the exporting transaction. For each key in the encrypted manifest, stream the immutable object from the processed bucket directly into an encrypted file. The filename is a hash of the key, not a resident name. Stop on any missing object or failed copy.

```bash
gpg --decrypt "$BACKUP_DIR/photo-keys.txt.gpg" | while IFS= read -r key; do
  digest=$(printf '%s' "$key" | sha256sum | cut -d ' ' -f 1)
  aws --endpoint-url "$PHOTO_S3_ENDPOINT" s3 cp "s3://$PHOTO_S3_BUCKET/$key" - | \
    gpg --batch --yes --encrypt --recipient "$BACKUP_RECIPIENT" > "$BACKUP_DIR/photos/$digest.gpg" || exit 1
done
```

Check the command exit status and verify every manifest key has an encrypted object. Temporary originals are not backed up; outstanding grants expire after restore. Protect the backup and record its location separately from the repository.

## Isolated restore rehearsal

Only restore into an explicitly authorized isolated database and private bucket. The target must not be the production database or bucket. Import the encrypted dump into an empty isolated database using the environment's restore credentials:

```bash
set -o pipefail
gpg --decrypt "$BACKUP_DIR/database.dump.gpg" | pg_restore --exit-on-error --no-owner --no-acl --dbname="$PGDATABASE"
```

Set `RESTORE_PHOTO_S3_BUCKET` and `RESTORE_PHOTO_S3_ENDPOINT` to the isolated target. For each key in the encrypted manifest, derive the same SHA256 filename, decrypt its object, and stream it into that bucket under the original key:

```bash
gpg --decrypt "$BACKUP_DIR/photo-keys.txt.gpg" | while IFS= read -r key; do
  digest=$(printf '%s' "$key" | sha256sum | cut -d ' ' -f 1)
  gpg --decrypt "$BACKUP_DIR/photos/$digest.gpg" | \
    aws --endpoint-url "$RESTORE_PHOTO_S3_ENDPOINT" s3 cp - "s3://$RESTORE_PHOTO_S3_BUCKET/$key" || exit 1
done
```

Check that every restored reference has an object and that authorized JPEG reads work. Record the result and any failure without recording personal data. Restoring a production backup to any environment requires separate authorization.

## Production rollout

1. After authorization, confirm the commit, quotas, canonical domain, database targets, backup, approved inventory and first Admin. Build the production candidate without assigning the production domain: `vercel deploy --prod --skip-domain`. Record the candidate and current deployment IDs. Check protected access without widening the write origin.
2. With the production migration owner's direct connection, run `npm --prefix backend run migrate` and `npm --prefix backend run migrate:status`. On a first release, verify the inventory and run `npm --prefix backend run admin:setup`; the authorized owner enters credentials privately. On later releases, schema changes must remain compatible with the previous API and worker during rollout and rollback.
3. Build and start the worker from the same commit using `compose.worker.yaml`. Export its environment in the shell, set `WORKER_PG_CA_FILE` to the CA certificate file, and run `docker compose -f compose.worker.yaml up --build -d`. Check Docker health and the worker's successful job passes, including an empty poll. Record the image ID and SHA. Never print resolved Compose configuration.
4. After the worker is healthy, set `CAMIN_CANDIDATE_DEPLOYMENT` to the recorded candidate ID and run `vercel promote "$CAMIN_CANDIDATE_DEPLOYMENT"`. Verify HTTPS, sign in, authenticated readiness and worker health. Record the active deployment ID, previous deployment ID, worker image ID, commit, migration version and verification outcome. Review provider allowance and worker health daily.

## Failure and rollback

A failed build or migration stops the rollout before worker replacement or promotion. Inspect migration status and fix forward using the migration checksum rules. If the replacement worker fails, restore the prior known healthy worker image before promotion. If checks fail after promotion, restore the previous Vercel deployment and matching worker against the compatible schema. On the first release, keep or take the domain out of service if there is no prior deployment. Verify provider delivery status before manually recovering an email interrupted after claim; its outcome may be unknown. Data restoration is a separately authorized recovery action.
