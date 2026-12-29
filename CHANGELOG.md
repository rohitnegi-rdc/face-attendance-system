# Changelog

## v0.0.9 - 2026-12-29
- Operator link: Take my photo opens the front camera in the page; the
  photo and a spinner show at once. An empty plant list says why.

## v0.0.8 - 2026-12-29
- Pump screens and the operator link open in English; admins tick Areas
  for Hindi in Settings (migration 066).
- New operators pick their plant from a search list; requests go only to
  that plant's plant managers, never admins. Not our plant forwards a
  request; Wrong plant? Change it on the phone (migration 065).
- Change pump and request registration list every pump of the Area.
  Visible Move them here button. Install steps on the first screen.

## v0.0.7 - 2026-12-28
- Operator face sign-in: one link (/operator) for every operator; their
  photo opens their pump, no pump ID or password. Off in every Area until
  an admin ticks it on the Operators page.
- New faces ask to join; the nearest plant managers choose the pump.
  Moves by the plant manager follow the phone. Sign out phone, audited.
- Pump screen: Put the app on your phone, on phones in a browser tab.
- Migration 064 (adds only). Deploy: DEPLOY_BRANCH=production.

## v0.0.6 - 2026-12-28
- Admin Users tab: every login with role, plant, Area, password state
  (never the password itself) and last sign-in, filtered by role, Area
  and default password. Reset password and Sign in as on each login, with
  a testing bar and Back to admin. Audited.
- Migration 063 (two columns per login table, kept by a trigger).

## v0.0.5 - 2026-12-28
- New Operators page for admins and plant managers: each pump's operator
  as a photo card. Filled by itself from the operator photos (3 shifts in
  30 days); managers add, move, rename and remove, audited, with history.
- npm run eval:operators: read-only check of face sign-in on past
  operator photos. Nothing on the pump side changes yet.
- Missed-day approvers are reminded every 3 days while a request waits.
- Migration 062 (new tables only). Deploy: DEPLOY_BRANCH=production.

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
