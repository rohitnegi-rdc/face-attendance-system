# Release notes: v0.0.6

What changes for people
- Admins get a Users tab (menu, above Vendors): every login in one list
  with its role, plant and Area, password state and last sign-in.
  Filter by role, Area and "still the default password"; search as you type.
- Passwords are never shown. A login shows Default password or Own password;
  Reset password sets the default again, as on the other pages.
- Sign in as opens the app exactly as that login sees it, for testing. An
  amber bar on every page says who you are testing as, with Back to admin;
  Sign out also goes back. Never as another admin or a disabled login.
  Audited as sign_in_as. Anything done while testing is real: turn on Test
  mode first when sending pump photos.

What does not change
- Every sign-in for everyone else, pump screens, attendance, emails.

Database
- Migration 063 adds last_login_at and password_is_default to admins,
  vendors, plant_managers and pumps, kept by a trigger. It checks every
  existing password once, so the migrate step may take up to a minute.
  Last sign-in starts filling from this release on.

Deploy
- DEPLOY_BRANCH=production bash scripts/deploy.sh

Checks: Users specs USR-01 to 05 pass, unit 113 of 113, svelte-check 0
errors, 390 px screenshots looked at. Full regression not run (user asked
for a quick release). Commit: 5198583.
