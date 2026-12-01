# Decisions superseded — app-camin

<!-- graffino-agentic:begin v1 -->
> Decisions that no longer apply. **Never obeyed**; read only to explain old code or a
> past choice. Each points to the entry that replaced it. `ledger-lint.py --fix`
> keeps this file in sync: superseded entries move here from `DECISIONS.md`, and
> their index lines move here from its index.
<!-- graffino-agentic:end -->

## Index
- D-006 · Activate local resident accounts by invitation · _superseded-by D-021_
- D-008 · Limit browser access to service status to one explicitly authorized account · _superseded-by D-021_
- D-005 · Apply versioned PostgreSQL migrations explicitly · _superseded-by D-046_
- D-047 · Host and release the noncommercial pilot within free plans · _superseded-by D-048_

### [Admin data](decisions/admin-data.md)
- D-012 · Restrict administrative data views to the authorized operator · _superseded-by D-021_
- D-021 · Approve access requests and delegate residence operations · _superseded-by D-022_

### [Laundry decisions](decisions/laundry-decisions.md)
- D-013 · Allow extended laundry use for blocks ending at 20:00 · _superseded-by D-042_
- D-014 · Authorize equipment operations separately and restore service manually · _superseded-by D-021_
- D-016 · Offer a five-minute hold when laundry service resumes · _superseded-by D-042_
- D-024 · Offer same-day laundry openings through Live-queue · _superseded-by D-042_
- D-028 · Confirm laundry attendance and apply temporary booking suspensions · _superseded-by D-031_
- D-031 · Confirm laundry attendance and cancel future reservations on suspension · _superseded-by D-032_
- D-035 · Remind residents 15 minutes before laundry use ends · _superseded-by D-042_
- D-036 · Send the end-of-use reminder by email without a registered push device · _superseded-by D-044_
- D-042 · Let operators configure the laundry schedule and notify residents of changes · _superseded-by D-043_
- D-044 · Send push-eligible laundry notices by email without a registered device · _superseded-by D-049_

---

## D-006 · Activate local resident accounts by invitation
- **Status:** superseded-by D-021
- **Rule:** Activate local resident accounts through single-use invitations
  issued from the terminal and valid for 48 hours. Authenticate with email and
  password and use sessions valid for 24 hours.
- **Why:** Demonstrate resident access before the shared resource inventory and
  operating rules are available.
- **Evidence:** The owner requested implementation of the approved resident
  invitation plan.

## D-008 · Limit browser access to service status to one explicitly authorized account
- **Status:** superseded-by D-021
- **Rule:** Service status in the browser requires a valid session for the one
  existing account that can be authorized through the local terminal command.
  The permission is absent by default and is checked on every request. Revoke
  the current permission before granting it to a different account.
- **Why:** Service diagnostics are restricted to the operator selected locally.
- **Evidence:** Owner requested implementation of the approved welcome and service
  status plan.

## D-005 · Apply versioned PostgreSQL migrations explicitly
- **Status:** superseded-by D-046
- **Date:** 2026-11-21
- **Rule:** Keep PostgreSQL schema changes in numbered SQL files. Apply them
  with the explicit backend migration command. Correct a successfully applied
  migration with a new file.
- **Why:** The local PostgreSQL volume persists between runs, so changes need
  to apply in order without rebuilding the database.
- **Rejected:** No rejected alternatives or reasons were recorded.
- **Evidence:** The project owner approved the migration plan after selecting
  manual Compose execution and forward corrections. See the
  [migration journal](../../AI_LOG.md#2026-11-21--p20-project-brief-and-postgresql-migrations)
  and [migration runner](../../backend/src/migrations.js). The owner
  reconfirmed the decision on 2026-11-27.
- **Source:** user · confidence high

## D-047 · Host and release the noncommercial pilot within free plans
- **Status:** superseded-by D-048
- **Date:** 2026-11-30
- **Rule:** Host the frontend and Express API on Vercel Hobby Services under
  one custom HTTPS origin per environment. Use separate Supabase Free
  PostgreSQL 17 and private Storage projects in Frankfurt for rehearsal and
  production. Run the worker on an existing Linux Docker host and use
  Resend Free SMTP. Rehearsal uses test data. Production starts with approved
  inventory and explicit Admin setup. An authorized operator releases a
  verified commit using the versioned runbook, applying migrations before
  replacing the worker and promoting the Vercel deployment.
- **Why:** The pilot needs timely background jobs, isolated verification and
  a repeatable release without new recurring costs.
- **Rejected:** The existing polling cadence needs a paid Render worker and
  exceeds the monthly Neon Free compute allowance. An on demand worker suits
  rehearsal but cannot cover unsupervised pilot reminders.
- **Evidence:** The owner approved the [Vercel deployment spec](../specs/0001-vercel-deployment/index.md)
  and the associated [Q-004](OPEN-QUESTIONS.md#q-004--what-is-the-repository-remote-and-release-process)
  answer.
- **Source:** user · confidence high
