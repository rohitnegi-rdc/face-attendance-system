# Release notes: v0.0.5

What changes for people
- Admins and plant managers get a new Operators page. Each pump's operator
  is a photo card beside the pump. Plant managers can add, move, rename and
  remove operators at their own plants. Every change is audited and every
  move is kept in a history.
- The list fills itself: whoever was in the operator photo of 3 shifts in
  the last 30 days is registered at their most recent pump. The worker
  checks every 15 minutes.
- Missed-day requests: the approver now gets a reminder every 3 days while
  a request is still waiting, not just once after 24 hours. Admins are
  still told once, after 48 hours.

What does not change
- Pump IDs, passwords and pump links, the pump screen and the shift flow.
  Nothing on the pump side reads the operators list yet.
- Admin and plant manager sign-in. Monitors without plants, business
  managers and business heads do not see the Operators page.
- Attendance rules, matching, fraud checks, reports, the 9 am email.

Database
- Migration 062 adds the operators tables and persons.operator_id. Nothing
  is changed or removed in existing tables.

Deploy
- The server is on the production branch, so:
  DEPLOY_BRANCH=production bash scripts/deploy.sh
  It backs up the database and photos, rebuilds, and rolls back on a
  failed health check.
- About 15 minutes later, run the face sign-in accuracy check (read only):
  docker compose exec app node scripts/eval-operator-signin.mjs

Checks: unit 110 of 110, Operators specs OPL-01 to 06 pass, missed-day specs
pass, svelte-check 0 errors, 390 px screenshots looked at. Full regression
not run for this release. Commits: 90176f1, ecbf8c8.
