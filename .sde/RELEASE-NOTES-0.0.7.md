# Release notes: v0.0.7

What changes for people
- Pump operators get one link for the whole company:
  https://ops.rdcc.ai/pump-attendance/operator (Hindi first, pictures).
  They take their photo and their pump opens: no pump ID or password.
  A close call asks for one more photo; it never guesses between two people.
- A new face can ask to join from the link (photo, optional name, location).
  The plant managers of the 3 nearest plants (within 50 km) see it at the
  top of Operators with a badge; no location or no plant near = admins.
  They choose the pump or turn it down with a reason. The waiting phone
  opens the pump by itself. Requests close after 7 days.
- The phone stays signed in. When a plant manager moves the operator, the
  same phone opens the new pump; an open shift start at the old pump keeps
  them there until it ends. Reminders follow the operator.
- The sign-in photo is used as the shift's operator photo (not taken twice).
  The operator's face and pump code are at the top of the pump screen.
- Operators page: the link with Copy and WhatsApp, join requests, "New
  person acting as operator" (Register or Ignore), last face sign-in, and
  Sign out phone for a lost phone. Admins tick which Areas have face
  sign-in ("Face sign-in by area"), audited.
- Every pump phone opening attendance in a browser tab sees "Put the app on
  your phone" (Chrome's button, the menu steps, or the iPhone Share steps),
  with Later. Never on a computer or inside the installed app.

What does not change
- Face sign-in is OFF in every Area after the deploy until an admin ticks one.
- Pump IDs, passwords and pump links keep working. The login page, admin
  and plant manager sign-in, attendance rules, matching and reports.

Database
- Migration 064: new tables operator_requests and
  operator_standin_dismissed; new columns on areas, operators,
  attendance_sessions and push_subscriptions. Adds only, nothing rewritten.

Deploy
- DEPLOY_BRANCH=production bash scripts/deploy.sh
- Then tick the trial Area on admin Operators and send the link.

Checks: OSI-01 to 09 and APP-01/02 pass (12 of 12 in the last run), Operators
list, Users, Pump links and Shift reminders specs pass (SRCH-01 timing flake
once, passed alone), unit 121 of 121, svelte-check and lint clean, 390 px
screenshots looked at. Full regression not run. Commit: c7deacf.
