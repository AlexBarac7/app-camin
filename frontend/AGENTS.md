# Frontend

## Overview

The React interface serves residents and operators in Romanian. Vite builds the browser assets and proxies local `/api` requests to Express.

## Key files

| File | Responsibility |
| --- | --- |
| [`src/main.jsx`](src/main.jsx) and [`src/ResidentAccess.jsx`](src/ResidentAccess.jsx) | Select and render resident account and resource screens by browser path. |
| [`src/App.jsx`](src/App.jsx) | Routes the welcome screen and Admin tools that sit outside the resident portal. |
| [`src/LaundryCalendar.jsx`](src/LaundryCalendar.jsx) | Displays Reservations and refreshes the calendar when Live-queue events arrive. |
| [`src/Notifications.jsx`](src/Notifications.jsx) and [`public/push-worker.js`](public/push-worker.js) | Register the service worker, manage subscriptions and open notices from push alerts. |

## Conventions

- Use relative `/api` paths for browser requests. The [API guide](../API.md) describes session cookies, response formats and the Live-queue event stream.
- Follow the [design guide](../docs/design/DESIGN.md) for existing screens and styling.
- For Web Push changes, see the [local Web Push checks](../docs/DEVELOPMENT.md#web-push) for HTTPS setup and installed app behavior.

_Drafted by /audit from the repo, worth a quick human pass. Edit freely: once a line stops matching this draft, later runs treat it as curated and will flag rather than overwrite it._
