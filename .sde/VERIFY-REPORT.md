# Verify report: v0.0.4 (late starter regularisation window, light gate)

Date: 2026-12-09 | Branch: develop @ fa38d57 (not pushed)
Scope: which days the missed day calendar offers a pump (b60974c, fa38d57).
Rule: a pump can ask for days from the 1st of the month of its own first
day, never before its Area launch, up to the day before its own first day.

## Checks (throwaway Docker database only)
| Check | Result |
|---|---|
| Regularisation specs (REG-01 to REG-21, escalation, voice) | PASS: 26 of 26 |
| New REG-19 Area launch limit, REG-20 no reach into earlier month, REG-21 approve one day, earlier days stay open | PASS |
| REG-19 before the fix | FAIL as wanted (test first) |
| Calendar at 390 px (REG-16, REG-17, REG-18, REG-09, REG-10) | PASS, no side scroll |
| npm run check | PASS: 0 errors, 0 warnings |
| Full regression (npm run test:regression) | 230 of 232 pass, 2 not caused by this change |
| Critical or high defects | none |

## The 2 other results in the full run
- UI-14 (date-format.spec.ts, source scan): FAILS the same way with this
  change removed. It flags date formats in PumpStatusBoard.svelte, date.ts,
  admin settings page and digestEmail.js, none touched here. Pre-existing.
  It clashes with the human date style (Thu, 22 Oct 2026) in use since
  2026-11. Needs its own fix, not part of this release.
- REM-02 (shift-reminders.spec.ts): timed out once in the full run, passes
  alone (re-run: 4 of 4 pass). Flaky.

## Not run (light gate)
- Tester click-through and Critique: Pro profile, small change in 1 file.
- Production data counts: server-read cannot read the database.

## Known limits
- A pump added late to an old Area can ask for the days of its first month
  only (not back to the Area launch). The approver decides each request.
- No test asserts the month navigation limit directly (REG-20 uses the day API).

## Verdict
PASS. Ready for Release Approval. No migration. Deploy: rebuild and restart.
