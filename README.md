# Căminul Meu

Căminul Meu helps residents book shared laundry equipment, join a Live-queue
and report maintenance issues. Administrators manage the schedule, requests
and reports for a pilot covering two laundry rooms and a drying room.

## First run

Use Docker with Compose. On Windows, enable Docker Desktop integration for
your WSL distribution. Run these commands from the repository root in Bash.

```bash
cp -n .env.example .env
read -rsp "PostgreSQL password: " POSTGRES_PASSWORD
export POSTGRES_PASSWORD
echo
docker compose up --build -d --wait
```

Compose starts PostgreSQL, applies pending migrations and loads the initial
equipment inventory on a fresh database. It then starts the API and frontend.
Use the same PostgreSQL password when restarting with the existing volume.

Create the first Admin on a fresh database using a password of 15–128
characters. The setup command prompts for the account email.

```bash
read -rsp "Admin password: " CAMIN_SETUP_PASSWORD
export CAMIN_SETUP_PASSWORD
echo
docker compose exec -e CAMIN_SETUP_PASSWORD backend npm run admin:setup
unset CAMIN_SETUP_PASSWORD
```

Sign in at [localhost:5173](http://localhost:5173). A clean-checkout test
reached Admin sign-in in about 20 seconds with Docker running and a warm
build cache. For resident invitations and photo uploads, see the
[Mailpit](docs/DEVELOPMENT.md#mailpit) and
[local photo storage](docs/DEVELOPMENT.md#local-photo-storage) profiles.

Check the stack with `docker compose ps -a`. The migration service exits
successfully once the schema is ready.

Stop the stack with `docker compose down`. Compose keeps the database volume
for later starts.

## Authentication and email

Residents join by invitation. From the welcome page, they submit their email
address via **Solicită acces**. Only Admin can approve the request and trigger
sending the invitation. The backend emails a single-use activation link to
that address. The link expires after 48 hours. The resident uses it to choose
a password, then signs in with their email address and password.

The backend uses Nodemailer to send invitations and password resets through
the configured SMTP server. The local pilot uses Gmail SMTP
(`smtp.gmail.com`) for delivery to real inboxes. For local testing,
[Mailpit](docs/DEVELOPMENT.md#mailpit) captures messages in a test inbox.

## Environment variables

Use [`.env.example`](.env.example) for these local defaults.

| Variable | Local value |
| --- | --- |
| `FRONTEND_PORT`, `BACKEND_PORT`, `PGPORT` | `5173`, `3000`, `5432` |
| `PGHOST` | `db` inside Compose |
| `POSTGRES_DB`, `POSTGRES_USER` | `app_camin_demo` |
| `POSTGRES_PASSWORD` | Set in the shell before running Compose |
| `APP_ORIGIN` | Defaults to `http://localhost:5173` |

The optional email, Web Push and photo storage settings are listed in
[`.env.example`](.env.example). Export credentials in the shell. See the
[configuration guide](docs/DEVELOPMENT.md#configuration) for each service.

## Architecture

```mermaid
flowchart LR
  Browser["Browser / installed app"] --> Frontend["React + Vite"]
  Frontend -->|/api| Backend["Express API and workers"]
  Backend --> DB["PostgreSQL"]
  Migrations["Compose migration service"] --> DB
  Backend --> Delivery["SMTP and Web Push"]
  Backend --> Photos["S3-compatible photo storage"]
```

[Architecture details](docs/agents/ARCHITECTURE.md) cover modules, permissions and data flow.

## Project status

**Ready in the local pilot**

- Laundry Reservations, Live-queue, rolling quotas, configurable hours and dated exceptions.
- Resident access, maintenance reports with optional photos, announcements and operator statistics.
- In-app notifications, Web Push and email fallback for accounts without a Push subscription.

**Still open**

- Public HTTPS deployment and production configuration for PostgreSQL, email and photo storage.
- Live pilot validation using the residence inventory, with at least 10 resident accounts and 20 real Reservations.

## Development checks

Use Node.js 22.12 or later and Python 3 for host-side checks.

```bash
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix backend test
npm --prefix frontend run build
python3 docs/agents/tools/ledger-lint.py
```

## Continuous integration

[GitHub Actions](.github/workflows/ci.yml) runs the checks above and the
[PostgreSQL integration suites](docs/DEVELOPMENT.md#postgresql-integration-tests).

## Documentation

- [Ghid de utilizare](http://localhost:5173/ghid-de-utilizare) — in-app help for residents and operators.
- [REST API](API.md) — routes, permissions, and request and response examples.
- [Local development](docs/DEVELOPMENT.md) — migrations, test accounts, SMTP, Web Push and photo storage.
- [Architecture](docs/agents/ARCHITECTURE.md) — modules, data flow and permissions.
- [Project brief](CONTEXT.md) · [Interview](INTERVIEW.md) · [Survey](SURVEY.md).
- [Design](docs/design/DESIGN.md) · [Repository workflow](AGENTS.md) · [AI work log](AI_LOG.md).
