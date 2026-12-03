# Release notes: v0.0.2

What changes for people
- The 9 am mail shows attendance by plant and pump first.
- The approval block (starts away from the pump) comes after it, with space.
- Wording of that block is plainer. The mail reads well on a phone.

What does not change
- Who gets the mail, the numbers, the schedule.
- No database migration. No new setting.

Deploy
- Worker image rebuild and restart on the server (bash scripts/deploy.sh).
- Roll back: the deploy script rolls back on a failed health check.

Checks: unit 96 of 96 pass, preview at 1000 and 390 px, audit PASS.
Change request: CR-001. Commits: f5ea1c1, ab3d3be, dca5d60.
