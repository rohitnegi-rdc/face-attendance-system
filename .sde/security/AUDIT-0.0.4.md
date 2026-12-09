# Security audit: v0.0.4 (scoped to the diff)

Diff: e1bb3a3..fa38d57 (2 files): src/lib/server/regularisationDays.ts,
tests/regression/regularisation-calendar.spec.ts.

## Findings
- Read-only query change: one extra SELECT (pump first day, Area launch) per
  calendar month or day check. All values are bound parameters ($1 to $5),
  no string built from user input.
- Access unchanged: pumpMonth and dayInfo are still called only after the
  existing pump scope check (requestScope). No new route, input or setting.
- Apply path unchanged: the same canApply check, crew rules and approver
  flow run. The window only opens more days to ask for; each still needs
  approval, and approved attendance does not move the pump's first day.
- Abuse view: more days can be asked for, so more requests are possible,
  limited to one month back and never before the Area launch.
- No dependency, schema, migration, secret or env change.

## Verdict
PASS. No critical, high or medium finding.

## Skipped scans (nothing to scan in this diff)
- npm audit (no package change), gitleaks (no config or env change),
  semgrep (no new input path), container and config checks, threat model.
