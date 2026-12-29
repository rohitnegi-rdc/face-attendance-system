# Release notes: v0.0.8

What changes for people
- Pump screens and the operator link open in English. Every Area is set
  to English by this release. To keep an Area in Hindi, an admin ticks it
  at Settings, "Open pump screens in Hindi in these areas". A phone where
  someone tapped EN or हिंदी keeps that choice.
- New operators pick their plant from a search list (nearest first when the
  phone shares its location). The request goes only to that plant's plant
  managers. Admins no longer get join requests or "New person acting as
  operator".
- Wrong plant: the plant manager taps "Not our plant" and sends the request
  on to the right plant; the operator's phone shows the new plant by itself.
  The operator can also tap "Wrong plant? Change it" while waiting. Cancel
  now really takes the request back.
- Change pump and "Register at this pump" list every pump of the manager's
  Area, grouped by plant with a search box, own plant first. Add operator
  still offers only the manager's own pumps.
- A visible "Operator from another plant? Move them here" button on the
  plant manager's Operators page.
- The install steps show on the first screen of the operator link, and on
  Chrome or Edge on a computer.

Database
- Migration 065: three columns on operator_requests (adds only).
- Migration 066: areas.pump_english set to true everywhere, default true.

Deploy
- DEPLOY_BRANCH=production bash scripts/deploy.sh

Checks: face sign-in, operators list, install, language, guide, users and
date specs: 31 of 32 pass. UI-14 (date format scan) fails on files this
release does not touch (date.ts, PumpStatusBoard, digest email, unchanged
since November). Unit tests for the install logic pass. 390 px screenshots
looked at. Full regression not run. Commit: 98ef50f.
