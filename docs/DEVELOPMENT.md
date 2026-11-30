# Local development

Start with the [README setup](../README.md#first-run). Compose publishes the
frontend on `5173`, the Express API on `3000` and PostgreSQL 17 on `5432`
on the host loopback interface. Vite proxies `/api` to the backend.

## Configuration

Copy [`.env.example`](../.env.example) for the local ports and database
identifiers. Compose maps `POSTGRES_DB`, `POSTGRES_USER` and `POSTGRES_PASSWORD`
to the backend `PG*` variables. Keep credentials in the shell. Use
`docker compose config --quiet` to validate configuration without displaying it.

| Setting | Purpose |
| --- | --- |
| `APP_ORIGIN` | Exact origin used in links and to authorize writes. Default is `http://localhost:5173`. Development also accepts the local frontend origins. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` | SMTP server and sender for account and notification emails. |
| `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASSWORD` | Authenticated SMTP with `starttls` (default) or `tls`. The `local` mode is limited to permitted development and test hosts. |
| `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Persistent Web Push configuration for the environment. |
| `PHOTO_S3_ACCESS_KEY`, `PHOTO_S3_SECRET_KEY` | Optional photo storage credentials. Compose supplies the internal endpoint and default bucket. |

Compose bind-mounts `backend/src` and `frontend/src`. Rebuild when changing
dependencies, SQL migrations, Vite configuration, Dockerfiles or built-in assets in
`frontend/public`, including the service worker. When changing environment
variables, recreate the affected container with the desired variables exported.

For host-only development against the Compose database, start the `db` service.
Set `PORT=3000`, `PGHOST=127.0.0.1`, `PGPORT=5432`, `PGDATABASE`, `PGUSER`
and `PGPASSWORD` in the backend shell, then run the two development servers
with `npm --prefix backend run dev` and `npm --prefix frontend run dev`.

### Start with saved credentials on Windows

From WSL, run `python3 scripts/local-compose.py save` once while the local
backend is configured for PostgreSQL, authenticated SMTP and Web Push.
This imports the active settings into Windows Credential Manager. Find the
entry `app-camin/local-compose` under **Windows Credentials → Generic
Credentials**. It belongs to the current Windows user on this computer.

Run `python3 scripts/local-compose.py status` to verify the entry and
`python3 scripts/local-compose.py up` to start the stack from any WSL
terminal under that Windows user. Add `--build` when the images need rebuilding.
The script supplies the saved credentials to Docker Compose in the process
environment. Keep ports and database identifiers in `.env`. After rotating
a credential, configure the local backend with it and run `save` again.

The script also saves configured photo storage settings. If the backend was
recreated without its photo credentials and the local `photo-store` container
still has them, run `python3 scripts/local-compose.py save --recover-photos`
to recover the credentials and bucket from that container, even if it is stopped.
With both photo keys saved, `python3 scripts/local-compose.py up` automatically
enables the `photos` profile.

## PostgreSQL migrations

Use numbered files in [`backend/migrations`](../backend/migrations). The runner
applies each file and its checksum in one transaction. It keeps successfully
applied files immutable.

On local startup, Compose runs the existing migration command in the
`migrate` service after PostgreSQL becomes healthy. The API starts after
the migration service exits successfully. Rebuild when adding a SQL migration
so the new file is included in the image.

```bash
docker compose up --build -d --wait
docker compose logs migrate
```

If the migration service fails, inspect its logs. With PostgreSQL running, use
`docker compose run --rm --build --no-deps migrate npm run migrate:status`
to read migration status. After correcting a pending migration, rebuild and
start the stack again. If an applied checksum differs,
restore the applied file and express the correction as a new migration.

## PostgreSQL integration tests

Create a separate disposable PostgreSQL 17 database for each suite. Export
`PGHOST`, `PGPORT`, `PGUSER` and `PGPASSWORD` for that test instance.

```bash
PGDATABASE=app_camin_migrations_test npm --prefix backend run test:migrations
PGDATABASE=app_camin_auth_test npm --prefix backend run test:auth
PGDATABASE=app_camin_reservations_test npm --prefix backend run test:reservations
```

Use fresh databases for reruns. The suites leave fixture data behind.

## Local resident access

After the first successful startup, create the initial Admin with an email address
and a password of 15–128 characters.

```bash
read -rsp "Admin password: " CAMIN_SETUP_PASSWORD
export CAMIN_SETUP_PASSWORD
echo
docker compose exec -e CAMIN_SETUP_PASSWORD backend npm run admin:setup
unset CAMIN_SETUP_PASSWORD
```

For an existing account, use
`docker compose exec backend npm run service-status:access -- grant`.
Use `revoke` for the current holder before transferring the single Admin slot.
Residents request access from the welcome page and receive an activation link
after Admin approval.

For isolated role tests, export `CAMIN_LOCAL_TEST_ACCOUNTS=true` and recreate
the backend. Provision `admin@example.test` with `admin:setup` and activate
`rezident@example.test` through the normal invitation flow. Use
`docker compose exec backend npm run equipment:access -- grant` or `revoke`
for the test resident to switch the account between Administrator and Rezident.

### Clean up expired sessions

```bash
docker compose exec backend npm run sessions:cleanup
```

With a host backend, use its `PG*` settings and run
`npm --prefix backend run sessions:cleanup`. The command removes expired sessions.

## Mailpit

Use the mail profile to capture invitations, password resets and notification
emails in a local test mailbox.

```bash
export SMTP_HOST=mailpit SMTP_PORT=1025 SMTP_SECURITY=local SMTP_FROM=invitatii@example.test
docker compose --profile mail up -d --wait
```

Open [Mailpit](http://localhost:8025) after triggering an event with a test
account. For a fallback check, use a recipient with zero registered Push devices.
For real email delivery, configure authenticated SMTP and a recipient-accessible
HTTPS `APP_ORIGIN`.

## Web Push

Set the three `VAPID_*` variables and recreate the backend. To generate a new
pair after installing backend dependencies, capture it directly in the shell.

```bash
read -r VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY < <(
  cd backend && node --input-type=module -e 'import {generateVAPIDKeys} from "web-push"; const {publicKey, privateKey} = generateVAPIDKeys(); console.log(publicKey, privateKey)'
)
export VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY
```

Set `VAPID_SUBJECT` to a valid contact `mailto:` URI or HTTPS URL. For testing
on a phone, use a private HTTPS origin, set `APP_ORIGIN` to it and set
`__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` to its hostname. Recreate the backend
and frontend with those settings. On iPhone, open the installed Home Screen app,
enable alerts in **Notificări**, then verify that an alert received with the app
closed opens its notice. Alert behavior is described in the in-app guide.

## Local photo storage

The optional `photos` profile starts SeaweedFS on the Compose network.
For manual Compose startup, provide shell credentials to enable report and
announcement uploads.

```bash
read -rsp "Photo storage access key: " PHOTO_S3_ACCESS_KEY
echo
read -rsp "Photo storage secret key: " PHOTO_S3_SECRET_KEY
echo
export PHOTO_S3_ACCESS_KEY PHOTO_S3_SECRET_KEY
docker compose --profile photos up -d --wait
```

Use both `--profile mail` and `--profile photos` when testing with both services.

## Troubleshooting

Use `docker compose ps -a` and `docker compose logs --tail=50 migrate backend frontend`
to inspect startup. With an existing database volume, use its original password.

```bash
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT 1;"'
docker compose exec backend node -e "fetch('http://127.0.0.1:3001/ready', { signal: AbortSignal.timeout(5000) }).then(async r => console.log(r.status, await r.json()))"
```

Admin can also open [Starea serviciilor](http://localhost:5173/admin/stare-servicii).
See [C-003](agents/CONTRACTS.md#c-003--admin-service-status-and-internal-readiness)
for endpoint behavior.
