# Decisions

## 2026-11-13: Anti-spoof checks stay off
- Type: User choice (owner: RNEGI)
- Options: turn on in production, or keep off (code default)
- Choice: keep off. Do not enable the anti-spoof flags or flag them as a defect.
- User's words: "Let anti spoof be off only"
- Note: spoofing risk (photo/screen/video) is accepted by the owner.

## 2026-11-13: Docker build uses npm ci
- Type: User choice (owner: RNEGI)
- Choice: use the safer `npm ci` in the Dockerfile instead of `npm install`. Apply as a fix on `develop`, after Plan Approval.
- User's words: "Use safer command"

## 2026-11-13: nginx is out of scope
- Type: User choice (owner: RNEGI)
- Choice: do not touch or review nginx. Not a defect, not in the task list.
- User's words: "You don't need to be concerned with nginx"

## 2026-11-13: Pump GPS database is read-only, owned by another user
- Type: User choice (owner: RNEGI)
- Choice: the second database (worker/gpsFeed.js, dump.pump_events) belongs to someone else. We only read it. Never write, migrate or change its schema.
- User's words: "Second database is owned by other user and our goal is just to read the database for pump GPS data"

## 2026-12-03 Pre-release v0.0.2 (CR-001)
- Version: v0.0.2, patch. Repo has no tags and no changelog; package.json says 0.0.1.
- Gate: light (mail layout only). Unit 96 of 96, preview at 1000 and 390 px,
  scoped security audit PASS. Full regression, Tester, Critique skipped by design.
- Develop pushed (4c99f1f..dca5d60). Main and production NOT touched.
- Waiting for: .sde/approvals/release-0.0.2.md from sde-hq.
- Applied: n/a (no accepted challenge items).

## 2026-12-09 Pre-release v0.0.4 (late starter regularisation window)
- User choice (via sde-hq): "They can regularize early days if they start late for the month". Window = 1st of the month of the pump's first day, up to the day before it, never before the Area launch. Replaces the wider rule of b60974c.
- Version: v0.0.4, patch. Tags drive versions; package.json stays 0.0.1 as before.
- Gate: light. Regularisation 26 of 26, full regression 230 of 232 (UI-14 pre-existing, REM-02 flaky), audit PASS. Tester and Critique skipped by design.
- Develop NOT pushed. Main and production NOT touched.
- Waiting for: .sde/approvals/release-0.0.4.md from sde-hq.
- Applied: n/a (no accepted challenge items).

## 2026-12-28 Release v0.0.5 (operators list, sign-in accuracy check)
- User choice: "Go ahead" to preparing v0.0.5 by moving production up to develop.
- Version: v0.0.5, patch. Migration 062 (new tables only).
- Gate: unit 110 of 110, OPL-01 to 06, missed-day specs, svelte-check 0 errors. Full regression not run.
- Develop and production pushed. Main NOT touched. The user deploys with DEPLOY_BRANCH=production.
- 13 Nov decisions above restored from the local copy (they were never committed).
