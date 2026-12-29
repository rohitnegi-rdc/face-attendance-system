# Release notes: v0.0.9

What changes for people
- Operator link: "Take my photo" opens the front camera inside the page,
  full screen, with a face outline and a big shutter button. No more rear
  camera or "Camera or Files?" question. A phone whose camera will not open
  is told so and uses its own camera picker on the next tap.
- The photo and "Checking your face" with a spinner show the moment the
  shutter is pressed; no blank wait. The photo stays on the "could not be
  checked" screen so the operator sees what went wrong.
- An empty plant list says "Face sign-in is not on yet in your area. Ask
  your plant manager." instead of "No plant found".

Database: no change.

Deploy
- DEPLOY_BRANCH=production bash scripts/deploy.sh
- Face sign-in must be ticked for Mumbai and Kerala on Admin, Operators.

Checks: operator sign-in spec 12 of 12 (OSI-12 new), pump language spec
2 of 2. 390 px camera screen looked at (test camera). Full regression not run.
