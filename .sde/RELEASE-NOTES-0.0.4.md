# Release notes: v0.0.4

What changes for people
- A pump that starts late in a month can now ask for the early days of
  that month. Example: a Kerala pump first used on 7 Dec can ask for 1 to 6 Dec.
- Days before the Area launch stay closed. A start in a later month does
  not reach back into the earlier month.
- The approver still decides each request, as before.
- The calendar opens from that first day of the month.

What does not change
- Pumps that started with the Area, who can approve, reminders, emails.
- No database migration. No new screen or setting.

Deploy
- Rebuild and restart the app (bash scripts/deploy.sh). Rolls back on a
  failed health check.

Checks: regularisation 26 of 26, full regression 230 of 232 (UI-14 old
failure, REM-02 flaky), audit PASS. Commits: b60974c, fa38d57.
Not known: how many Kerala pumps and days are affected (no database read).
