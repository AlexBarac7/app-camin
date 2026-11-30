# Backend

## Overview

Express serves the application API. PostgreSQL holds accounts, Reservations, reports and pending jobs. The local server starts the laundry and notification workers alongside the API.

## Key files

| File | Responsibility |
| --- | --- |
| [`src/app.js`](src/app.js) | Composes Express routes and accepts dependencies used by route tests. |
| [`src/server.js`](src/server.js) | Starts HTTP listeners and background workers, then closes them on shutdown. |
| [`src/modules/auth/auth.routes.js`](src/modules/auth/auth.routes.js) | Resolves sessions and checks origins for writes. |
| [`src/migrations.js`](src/migrations.js) and [`migrations/`](migrations/) | Apply numbered SQL migrations and verify the checksums of files already applied. |

## Conventions

- See the [API guide](../API.md) for route behavior and the [architecture guide](../docs/agents/ARCHITECTURE.md) for transaction boundaries and worker responsibilities.
- Correct an applied migration with a new numbered file. Compose applies pending migrations before starting the API. See the [migration guide](../docs/DEVELOPMENT.md#postgresql-migrations).
- `npm --prefix backend test` runs the Node.js test suite. The migration, authentication and Reservation integration suites each need a fresh PostgreSQL database. See the [integration test commands](../docs/DEVELOPMENT.md#postgresql-integration-tests).

_Drafted by /audit from the repo, worth a quick human pass. Edit freely: once a line stops matching this draft, later runs treat it as curated and will flag rather than overwrite it._
