# Changelog

## v0.0.4 - 2026-12-09
- A pump that starts late in a month can ask for the early days of that
  month (7 Dec start: 1 to 6 Dec). Never before the Area launch, never
  into an earlier month. The approver still decides.
- No database change. Deploy: rebuild and restart.

## v0.0.3 - 2026-12-05
- New Kerala pump KOPR1PUMP at KER-Kochi 1 Edyar, vendor PR ENTERPRISES
  (created if missing). Login kopr1pump@pumps.rdc with the default pump
  password, change asked at first sign-in.
- Kerala launch test: expects the new pump and the current Kottayam plant
  manager (Abhilash M Nair, migration 060).
- Data migration 061 runs when the app starts. Deploy: rebuild and restart.

## v0.0.2 - 2026-12-03
- 9 am attendance mail: the "started work away from the pump, waiting
  for approval" block now comes after the attendance by plant and pump
  table, with clear spacing, so attendance status is read first.
- One spacing rhythm for the whole mail, fits a phone width.
- Plainer wording for the approval block.
- No database change. Deploy: rebuild and restart the worker.
