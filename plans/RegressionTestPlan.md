# Regression Test Plan

A living catalogue of every behaviour the app must keep. Each scenario has a stable ID. When a bug
is fixed, its scenario is added here (or its status flips to Covered) **in the same change**, and
it is never deleted. This makes "did this change break an earlier fix?" a test result instead of a
memory exercise.

Companion: [ProductionReadinessAudit-2026-10-08.md](ProductionReadinessAudit-2026-10-08.md). Its
blockers appear below as scenarios with status **RED**. Those are tests written to fail today and
pass once the fix lands.

---

## 1. Test tiers

| Tier | What | Runs | Time budget | Command (target) |
|---|---|---|---|---|
| 0 Static | `svelte-check`, ESLint, Prettier, `bash -n` on scripts | Every change, before push | < 1 min | `npm run check && npm run lint` |
| 1 API + worker (regression gate) | HTTP calls against the built app, real Postgres, real worker, **stub AI service** with deterministic embeddings | Every change, before push | about 3 min | `npm run test:regression` |
| 2 Browser E2E | Playwright per role, desktop and phone width | Before every deploy (manual), and after UI changes | < 15 min | existing `test:e2e:*` configs |
| 3 Model accuracy | Golden small-group corpus, Pins/LFW approval gate | Only when detection model, embedding model, threshold or matching logic changes | 10–60 min | `eval:golden:run`, `eval:approve` |
| 4 Load and concurrency | Burst submissions, same-Area contention, worker scaling | Before go-live, and after worker or DB changes | 10–30 min | `test:attendance:load`, `eval:attendance:concurrency:*` |

**Why Tier 1 is the key missing piece.** Today every attendance test needs the real ML model.
Results then depend on the photos and the model rather than on our code, so the tests are slow and
sometimes ambiguous. A stub AI service turns face matching into a controlled input:

- The stub implements `POST /internal/face/extract` and `GET /health` with the same response shape as `ai-service/main.py`.
- The test registers what a photo "contains" before uploading it: `photo sha256 -> [identity "W1", identity "W2"]`.
- Each identity maps to a fixed 512-dim unit vector. A variant `W1~0.9` returns a vector with cosine 0.9 to `W1`, so tests can sit exactly above or below `FACE_MATCH_THRESHOLD`.
- Photos are tiny generated PNGs with a random pixel, so every photo has a unique hash.

The Tier 1 runner then covers pairing, matching, fraud, review and rollups exactly and
repeatably. The real model is tested only in Tier 3, where accuracy is the actual question.

**Clock control.** The server uses `now()`. Tests move time by back-dating rows
(`UPDATE attendance_sessions SET submitted_at = submitted_at - interval '10 hours'`) rather than
waiting. IST date-boundary cases set `submitted_at` to explicit instants such as `23:50 IST`.

**Isolation.** Each run creates its own Area, Plant, Vendor and Pumps with a run-id prefix and
deletes them at the end. Tests never touch seed or real data, so the suite can also run against a
staging copy of production.

---

## 2. Scenario catalogue

Status values:
- **Covered**: an automated test exists.
- **Partial**: some of it is tested.
- **Missing**: no test yet.
- **RED**: a known bug; the test should fail until it is fixed.

Priority: P0 = must pass to deploy, P1 = must pass before go-live, P2 = important.

### AUTH: login and sessions

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| AUTH-01 | Valid login for each role (admin, vendor, plant manager, pump) | 200, cookie set, redirected to the role's home | 1, 2 | P0 | Covered (auth-rbac.spec) |
| AUTH-02 | Wrong password, unknown email, empty fields | 401, 401, 400. The same message for wrong password and unknown email (no account enumeration) | 1 | P0 | Covered (auth-rbac.spec) |
| AUTH-03 | Email case-insensitive (`ADMIN@x` logs in as `admin@x`) | 200 | 1 | P1 | Covered (auth-rbac.spec) |
| AUTH-04 | Disabled pump login | 403 "Account disabled" | 1 | P0 | Covered (auth-rbac.spec) |
| AUTH-05 | Disabled pump with a token that is still valid submits a photo | 403, no session row created | 1 | P0 | Covered (auth-rbac.spec) |
| AUTH-06 | First login with `must_change_password` | Every page redirects to `/change-password`. Every API returns 403 except password and logout. A pump is never asked, even with the flag set (changed 2026-10-27) | 1 | P0 | Covered (auth-rbac.spec) |
| AUTH-07 | Change password: 7 characters, mismatch, valid at 8 (minimum 8 since 2026-10-26) | 400, 400, 200 + new 7-day cookie, flag cleared | 1 | P0 | Covered (auth-rbac.spec) |
| AUTH-08 | Temporary token expires after 15 min | Redirected to login | 1 | P2 | Missing |
| AUTH-09 | Tampered or expired JWT | Treated as logged out | 1 | P0 | Covered (auth-rbac.spec) |
| AUTH-10 | Logout | Cookie removed, protected page redirects to login | 1, 2 | P0 | Covered (`interactive-ui-audit`) |
| AUTH-11 | HTTPS (`x-forwarded-proto: https`) sets a `Secure` cookie named `session`; HTTP sets `session_http` | As stated | 1 | P1 | Missing |
| AUTH-12 | Google OAuth: unknown email, disabled pump, valid account | Rejected, rejected, logged in | 1 (stub Google) | P2 | Missing |
| AUTH-13 | Brute force: 20 wrong passwords for one email in 1 min | Throttled (429) | 1 | P1 | Won't do (decided 2026-10-08, no rate limit for v1) |
| AUTH-14 | Admin resets a vendor or pump password | Old password fails; new one forces a password change | 1 | P1 | Missing |
| AUTH-15 | Fresh database (migration 026) | `admin@attendance.rdc` / `Admin1234!` exists, logs in with `mustChangePassword: true`. A database that already has an admin gets none | 1 | P0 | Covered (auth-rbac.spec) |
| AUTH-16 | Fresh database (migration 027) | Pumps, plants, areas and vendors from `027_pump_vendors.csv` exist; `aslpwwi2@pumps.rdc` / `Test1234!` logs in as a pump with `mustChangePassword: false` (pumps are never asked since 2026-10-27). A database that already has pumps gets no import | 1 | P0 | Covered (auth-rbac.spec) |
| AUTH-17 | Fresh database (migrations 028, 029) | Plant managers from `028_plant_managers.csv` are assigned to their plants (e.g. MUM-Deonar); migration 059 (2026-11-25) gives each the starting password `Test1234!`: signing in with it forces a password change, Google sign-in unchanged. The Mumbai area has the location check on, so a held shift start emails its plant manager | 1 | P0 | Covered (auth-rbac.spec) |
| AUTH-18 | Eye button on sign-in and first sign-in (`/change-password`) | Shows the typed password, hides it again; on first sign-in it shows both boxes | 1 | P1 | Covered (auth-rbac.spec, browser) |

### RBAC: who can see what

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| RBAC-01 | Matrix: every role × every page prefix (`/admin`, `/vendor`, `/plant-manager`, `/pump`) | Own prefix 200; another role's home 302 to the login's own home (bug 2026-11-05: the Chrome app shortcut opens /pump, an admin saw "Forbidden"); pages inside it 403; anonymous 302 to login | 1 | P0 | Covered (auth-rbac.spec) |
| RBAC-02 | Matrix: every role × every `/api/*` route | Allowed only as in `hooks.server.ts`; others 401 or 403 | 1 | P0 | Covered (auth-rbac.spec) |
| RBAC-03 | Pump A reads pump B's photo or status | 403 | 1 | P0 | Covered (auth-rbac.spec) |
| RBAC-04 | Pump A approves or retries pump B's session | 403, nothing changed | 1 | P0 | Covered (auth-rbac.spec) |
| RBAC-05 | Plant manager reads the photo of a pump at a plant not assigned to them | 403 | 1 | P0 | Covered (auth-rbac.spec) |
| RBAC-06 | Plant manager POSTs to the attendance API (submit, approve, retry) | 403 | 1 | P0 | Missing |
| RBAC-07 | Vendor pages show only that vendor's pumps, people and attendance (two vendors in one Area) | No rows from the other vendor, on every vendor page and filter | 1 | P0 | Covered (auth-rbac.spec) |
| RBAC-08 | Plant manager pages show only assigned plants | Same as RBAC-07 | 1 | P0 | Missing |
| RBAC-09 | Admin form actions (`?/resolveFraudSession`, `?/createVendor`, ...) POSTed by a vendor | 403, no DB change | 1 | P0 | Covered (auth-rbac.spec) |
| RBAC-10 | Export with filters as a non-admin | 401 or 403 | 1 | P0 | Missing |

### SUB: photo submission

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| SUB-01 | First photo of the day | 202, session `morning`, `pairing_status=open`, job queued | 1 | P0 | Covered (attendance.spec) |
| SUB-02 | Same bytes uploaded twice (same pump or another pump) | 409 "Duplicate photo", one row only | 1 | P0 | Covered (attendance.spec) |
| SUB-03 | File over 18 MB, empty file, wrong type (PDF) | 413, 413, 415. No row and no file left on disk | 1 | P0 | Covered (attendance.spec) |
| SUB-04 | No `photo` field | 400 | 1 | P1 | Missing |
| SUB-05 | Two submissions from one pump at the same instant | One accepted, the other 409. Never two mornings | 1, 4 | P0 | Covered (concurrency suite) |
| SUB-06 | GPS lat and lng stored; missing GPS still accepted | As stated | 1 | P2 | Missing |
| SUB-07 | Submit while the morning is still `pending` or `processing` | Clear 409 telling the operator to wait (today: misleading "Concurrent submission already recorded") | 1 | P1 | Covered (attendance.spec, fixed 2026-10-08) |
| SUB-08 | DB failure mid-submit | 500, no orphan photo file | 1 | P2 | Missing |

### PAIR: morning and evening pairing, dates, time zone

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| PAIR-01 | Evening before the minimum gap | 409 with time remaining; `/today` shows `can_submit=false` and the correct `next_allowed_at` | 1 | P0 | Covered (attendance.spec, fixed 2026-10-08) |
| PAIR-02 | Evening at or after 9h | `evening`, both rows `paired`, linked both ways | 1 | P0 | Covered (attendance.spec) |
| PAIR-03 | Third photo after the day is complete | 409 "Day complete" | 1 | P0 | Covered (attendance.spec) |
| PAIR-04 | Morning 23:30 IST, evening 08:45 IST next day | Evening has the morning's `session_date` | 1 | P0 | Covered ("midnight pairing") |
| PAIR-05 | Morning older than the pairing window | Morning `expired`, `days_morning_only` +1 exactly once, next photo is a fresh morning | 1 | P0 | Covered (attendance.spec) |
| PAIR-06 | Expiry triggered by `/today`, by submit and by the worker sweep, all at once | Rollup counted once | 1 | P0 | Partial |
| PAIR-07 | Missed end: a start with no end for longer than the pairing window (default 24 h) | Start auto-closes as start only (`closed_by = timeout`); the next photo is a new shift start | 1 | P0 | Covered (attendance.spec; rule changed 2026-10-08 from a 16 h window to the single-button shift flow) |
| PAIR-08 | Only one photo at 18:00 | It is a shift start (any time of day); the shift ends by an end photo after the gap, the pump's End session button, an admin fix or the 24 h auto-close | 1 | P1 | Covered (decided 2026-10-08: single-button shift flow, see SHIFT-01..10) |
| PAIR-09 | `session_date` is computed in IST even when the container TZ is UTC | Run the app with `TZ=UTC` and submit at 00:30 IST | 1 | P0 | Covered (regression run uses TZ=UTC) |
| PAIR-10 | Morning in `review`: `/today` state is `review`; submit is blocked with a clear message | As stated | 1 | P1 | Partial |
| PAIR-11 | Morning `failed` (no faces): operator retries, then submits again | New morning accepted | 1 | P0 | Covered |

### WRK: worker and job queue

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| WRK-01 | Job processed: `queued` → `claimed` → `done`; session ends `completed` or `review` | As stated | 1 | P0 | Covered (every regression scenario) |
| WRK-02 | AI service returns 500 or times out | Retried up to the attempt limit, then session `failed` with a readable reason | 1 (stub returns 500) | P0 | Covered (fraud-review-admin.spec REV-03, worker.spec WRK-11) |
| WRK-03 | Worker killed mid-job | Stale claim re-claimed after the timeout; processed once | 1 | P0 | Covered (worker.spec) |
| WRK-04 | Two workers, 20 jobs | Each job processed exactly once | 1, 4 | P0 | Covered (the regression gate runs two workers; concurrency.spec checks one AI call per photo) |
| WRK-05 | Two pumps in one Area at the same instant with the same face | Exactly one wins; the other gets a fraud flag (`SERIALIZABLE` retry) | 1, 4 | P0 | Covered (concurrency.spec CONC-02, five pumps) |
| WRK-06 | Zero faces in photo | Session completes with no attendance; operator sees "no faces found" | 1 | P0 | Covered (existing e2e) |
| WRK-07 | Heartbeat stops | `/api/health` reports `worker: unavailable` within the timeout | 1 | P1 | Missing |
| WRK-08 | Worker dies during the job's last attempt | Job `error`, session `failed` with a Retry message, `/api/health` stops counting it as stale, pump can Retry. Before 2026-10-15 it stayed `processing` forever and kept `/api/health` at 503, which also failed every deploy health check | 1 | P0 | Covered (worker.spec, fixed 2026-10-15) |
| WRK-09 | Worker restarts (same hostname) holding claimed jobs | It hands them back at start-up, not after the 10-minute claim timeout | 1 | P1 | Covered (worker.spec, fixed 2026-10-15) |
| WRK-10 | AI service fails twice, then answers | Retries wait (`JOB_RETRY_BASE_SECONDS`, doubling), then the photo is processed and the old error text is cleared. Before: three attempts in about a second, so an AI restart failed every photo in flight | 1 | P0 | Covered (worker.spec, fixed 2026-10-15) |
| WRK-11 | AI service never answers within `AI_REQUEST_TIMEOUT_MS` | `failed` with "The face service did not answer...", technical error only in `attendance_jobs.last_error` | 1 | P0 | Covered (worker.spec, fixed 2026-10-15) |
| WRK-12 | Photo file missing on disk | `failed` with a readable reason, no file path shown to the pump | 1 | P1 | Covered (worker.spec, fixed 2026-10-15) |
| WRK-13 | Two workers running | Both write heartbeats | 1 | P2 | Covered (worker.spec) |
| WRK-14 | Slow AI service (2 s per photo) | Photo still processed, no retry | 1 | P1 | Covered (worker.spec) |

### CONC: many pumps at once, races (added 2026-10-15)

Two workers process the queue during the regression gate, so these also race across workers. A
typical run logs about 40 `SERIALIZABLE` conflicts, all retried; the results must still be exact.

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| CONC-01 | Five pumps in one Area submit at the same instant, 6 workers each | All five reach review, 6 evidence rows each, one AI call per photo, no fraud flags, workers numbered 1 to 6 per pump | 1 | P0 | Covered (concurrency.spec) |
| CONC-02 | One worker appears in all five photos at once | Counted at exactly one pump, fraud-flagged at the other four, all flags name the same person | 1 | P0 | Covered (concurrency.spec) |
| CONC-03 | Five full shifts at once: start, approve, end, approve all simultaneous | No duplicate people; yearly `days_present` = 30, no start-only or end-only days | 1 | P0 | Covered (concurrency.spec) |
| CONC-04 | One pump taps submit five times at once | One 202, four 409, one session | 1 | P0 | Covered (concurrency.spec) |
| CONC-05 | Approve tapped three times at once on an end photo | One 200, two 409, day counted once | 1 | P0 | Covered (concurrency.spec) |
| CONC-06 | End session and an end photo at the same instant | Exactly one wins; the start is either closed by the pump or paired, never both | 1 | P0 | Covered (concurrency.spec) |
| CONC-07 | Same photo bytes from two pumps at the same instant | One 202, one 409 | 1 | P1 | Covered (concurrency.spec) |
| CONC-08 | Five pumps with a slow AI service (1.5 s per photo) | All finish without a retry, in under 12 s | 1 | P1 | Covered (concurrency.spec) |

### ERR: what the user sees when something breaks (added 2026-10-15)

Any system failure shows the toast "Something went wrong. Please contact Admin." (`src/lib/toast.svelte.ts`,
`Toaster.svelte` in the root layout). A full-page server error shows `+error.svelte` with a short
reference that is also in the server log (`handleError` in `hooks.server.ts`). Expected refusals
(wrong password, duplicate photo, 409) stay inline messages without the toast.

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| ERR-01 | API call answers 500 on the pump screen | Contact-admin toast, failed state with Retry | 1 (browser) | P0 | Covered (errors.spec) |
| ERR-02 | Connection lost on the pump screen | Contact-admin toast "could not be reached", not a stuck screen | 1 (browser) | P0 | Covered (errors.spec) |
| ERR-03 | Unhandled server exception on a page | Error page with the contact-admin message and an 8-character reference, no SQL or stack | 1 (browser) | P0 | Covered (errors.spec) |
| ERR-04 | Data request behind a failing page | Carries the contact-admin message, no internals | 1 | P1 | Covered (errors.spec) |
| ERR-05 | Unknown URL | "Page not found", no contact-admin toast | 1 (browser) | P2 | Covered (errors.spec) |

### MATCH: identity (stub embeddings make these exact)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| MATCH-01 | New face at a pump | New `pending_review` person "Worker N"; session `review` | 1 | P0 | Covered (fraud-review-admin.spec) |
| MATCH-02 | Same face next day at the same pump, similarity just above the threshold | Matched to the same person; no new person | 1 | P0 | Missing |
| MATCH-03 | Similarity just below the threshold | New person (then the merge-candidate flow) | 1 | P0 | Covered (fraud-review-admin.spec) |
| MATCH-04 | Morning and evening, same pump, same face | Same person, both flags true, **no fraud flag** | 1 | P0 | Covered (fraud-review-admin.spec) |
| MATCH-05 | Five workers in one photo | Five evidence rows, five attendance rows | 1 | P0 | Covered (fraud-review-admin.spec) |
| MATCH-06 | Threshold comes from env | Changing `FACE_MATCH_THRESHOLD` changes the MATCH-02/03 outcome | 1 | P1 | Covered (fraud-review-admin.spec, default 0.28 from env, fixed 2026-10-08) |
| MATCH-07 | Gallery: a match against any of the ~5 recent vectors counts | As stated | 1 | P2 | Missing |
| MATCH-08 | `display_seq` stays unique and gap-free under concurrency | As stated | 4 | P1 | Missing |
| MATCH-09 | New worker first seen at a shift end the pump has not completed, same face at the next day's start | Same person (local match includes `pending_review`, like the fraud check); retrying the start keeps the worker found by the end | 1 | P0 | Covered (fraud-review-admin.spec; unit: tests/unit/faceQueries.test.ts, fixed 2026-10-23) |
| MATCH-10 | Weak match (0.30) at the shift end | Counts attendance for the same person, but the face is kept out of the gallery (`in_gallery` false); the start face is the anchor. Close calls, anchor trimming, "Incorrect person match" and Not fraud in unit tests | 1 | P0 | Covered (fraud-review-admin.spec; unit: tests/unit/gallery.test.ts, fixed 2026-10-23) |
| MATCH-11 | Two faces in one photo both closest to the same worker (weaker face listed first) | Two people: the stronger face keeps the worker, the other takes its next-best worker or becomes a new one; nothing for the operator to decide | 1 | P0 | Covered (fraud-review-admin.spec; unit: assignFaces in tests/unit/faceQueries.test.ts, fixed 2026-10-23) |

### FRD: cross-pump fraud (falsified-photo check is off for v1)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| FRD-01 | Worker present at pump A, then the same face at pump B, same Area, same day | Fraud flag on B; worker **not** marked present at B | 1 | P0 | Covered (fraud-review-admin.spec) |
| FRD-02 | Same as FRD-01 but different Areas | No flag; treated as a new person at B | 1 | P0 | Covered (fraud-review-admin.spec) |
| FRD-03 | Order symmetry: B first then A gives the same outcome as A then B | Flag raised in both orders | 1 | P0 | Covered (fraud-review-admin.spec) |
| FRD-04 | RDC Area-split vendor: two RDC logins in one Area | Flagged exactly like any other vendor | 1 | P0 | Missing |
| FRD-05 | Brand-new worker (`pending_review`) at A, same face at B | Flagged | 1 | P0 | Covered (fraud-review-admin.spec, fixed 2026-10-08) |
| FRD-06 | Pump A's session still in `review` when B submits the same face | Flagged | 1 | P0 | Covered (fraud-review-admin.spec, fixed 2026-10-08) |
| FRD-07 | Pump retries a completed session that carries a fraud flag | Refused; flag stays | 1 | P0 | Covered (fraud-review-admin.spec, fixed 2026-10-08) |
| FRD-08 | Admin marks a flag "not fraud" | Worker becomes present for that day, rollups adjusted | 1 | P1 | Covered (fraud-review-admin.spec: new worker and existing worker, fixed 2026-10-08) |
| FRD-09 | `PHOTO_SPOOF_CHECK_ENABLED=false` | A screen-capture photo is processed normally; pump not disabled | 1 | P0 | Covered (`attendance-anti-spoof`, needs re-run) |
| FRD-10 | `fraud_detected` session marked normal by admin | Reprocessed once; pump re-enabled; never re-flagged | 1 | P1 | Partial |
| FRD-11 | Admin confirms fraud; a resolved flag cannot be resolved again | Worker stays absent; second decision refused | 1 | P1 | Covered (fraud-review-admin.spec) |
| FRD-12 | Pump review of a photo with a face already marked at another pump (bug 2026-10-21: "Needs review" row had no face) | Status API gives the held face crop from this photo (`fraud_flags.face_crop_url`), the pump page shows it as a face row with preview; guest faces get rows too | 1 | P1 | Covered (fraud-review-admin.spec) |
| FRD-13 | Test mode, an admin switch at /admin/settings with no server env (changed 2026-10-26) | Always shown on the settings page; on: same person at two pumps gives no flag and a worker at each, every admin page shows a red banner with since when and by whom; off: flagged again, and the old `fraud_check_disabled` key (removed by migration 038) never switches the check off; Reset to production defaults turns it off; audited (`set_test_mode`) | 1 | P1 | Covered (fraud-review-admin.spec) |
| FRD-14 | Worker at pump B yesterday (sharp face) and today (worse face); at pump A a face close only to yesterday's photo | No flag: the check compares only faces saved from B's sessions of the same shift date, never older gallery faces | 1 | P0 | Covered (fraud-review-admin.spec, fixed 2026-10-23) |
| FRD-15 | Name the worker after Not fraud (added 2026-10-29) | After Not fraud the card stays first and shows a name box for the worker marked present at the flagged pump: empty with "Give this worker at X a name" for a new worker (Not fraud creates it unnamed), the current name otherwise. Save name renames in place (`rename_person` audit) and the box keeps the name for a later fix | 1 | P1 | Covered (fraud-rename.spec) |

### REV: pump review, approve, retry

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| REV-01 | Approve a `review` session | `completed`; new people become `active`; evening approval finalizes rollups once | 1 | P0 | Covered (fraud-review-admin.spec) |
| REV-02 | Approve twice or approve a non-review session | 409, rollups unchanged | 1 | P0 | Covered (fraud-review-admin.spec) |
| REV-03 | Retry a `failed` session | Rows, files and the job removed; a fresh submit works | 1 | P0 | Covered (fraud-review-admin.spec) |
| REV-04 | Retry the morning while its evening is paired | 409 "Retry the evening first" | 1 | P1 | Missing |
| REV-05 | Retry an evening that already finalized rollups | Rollups decremented exactly once; morning back to `open` | 1 | P0 | Covered |
| REV-06 | Retry a `completed` session from 30 days ago | Refused (pump-side) | 1 | P0 | Covered (fraud-review-admin.spec, fixed 2026-10-08) |

### ADM: admin operations

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| ADM-01 | Manual correction: mark a missed worker present | Attendance and rollups updated; correction audited with admin id | 1, 2 | P0 | Covered (`admin-attendance-correction`) |
| ADM-02 | Mark duplicate, then undo | Counts return to the original values | 1 | P0 | Partial |
| ADM-03 | Merge two persons of the same pump | Vectors and attendance moved; no double counting on a shared day; logged | 1 | P0 | Partial |
| ADM-04 | Merge candidates never offer persons from two different pumps | As stated | 1 | P0 | Missing |
| ADM-05 | Dismissed merge pair does not reappear | As stated | 1 | P1 | Covered |
| ADM-06 | Flagged guest: promote to person, dismiss | As stated | 1, 2 | P1 | Covered |
| ADM-07 | Reactivate a disabled pump | Login works again | 1 | P1 | Missing |
| ADM-08 | Create vendor and pump; duplicate email | Created, then a clear error with no partial rows | 1 | P0 | Missing |
| ADM-09 | Assign a plant manager to a plant; reassign | History row written; old manager loses access immediately | 1 | P1 | Missing |
| ADM-10 | Every admin action is audited (who, when) | As stated | 1 | P2 | Partial |

### SET: admin attendance settings (added 2026-10-08)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| SET-01 | Default 24 h pairing window; admin sets 16 h | With 24 h a photo 17 h after the start is its end; with 16 h the start auto-closes and the photo starts a new shift | 1 | P0 | Covered (attendance.spec) |
| SET-02 | Admin shortens the evening gap to 5 min for testing | Evening refused before 5 min, accepted after; change is in the audit log | 1 | P0 | Covered (attendance.spec) |
| SET-03 | Invalid values (window not longer than gap, 0, out of range) | Refused, nothing stored | 1 | P0 | Covered (attendance.spec) |
| SET-04 | Reset to defaults | Stored values removed; 540 min and 24 h apply | 1 | P1 | Covered (attendance.spec) |
| SET-05 | 9 am email: business managers and business heads | Business heads are one per plant (migration 052 imports the mapping): an admin gives a plant to a new head at /admin/business-heads (email stored lower case, audited `business_head_assign`), it persists after reload, appears only on the Business heads list, /admin/settings lists it in CC for that Area (read only, no add box), Remove closes the login and frees the plant; a business head lands on Missed days, sees only its plants' pumps and every POST is refused (403, even the decisions a business manager may post); a non-admin cannot change heads; the email shows each missed day request (reason, note, voice note, waiting for whom / approved / rejected and why) under its pump. Unit: To has the Area's business managers (not a removed one, not another Area's), CC adds the heads of the Area's plants without repeats (not a removed one), a cancelled request is left out | 1 | P1 | Covered (digest-business-heads.spec, attendanceDigest.test) |
| SET-06 | 9 am email: CC by area | Each Area has its own CC beside the global CC: Settings shows 5 areas before typing (ticked first) and the 4 best matches while typing (names starting with the text first, then containing it, "No area matches" when none); an admin adds two addresses at once (lower case), the search stays, the global CC is unchanged, they persist after reload, Remove takes one, both audited `update_area_cc`; a bad address or a repeat adds nothing and says why; a non-admin cannot change it. Unit: CC = global, then the Area's own, then the heads of its plants, no repeats, not on another Area's email | 1 | P1 | Covered (area-cc.spec, attendanceDigest.test) |
| SET-07 | 9 am email: plant managers, and who the log names | To holds only the admins and the Area's monitors; CC the global list, the Area's CC, then from its plants the business heads, business managers and plant managers (disabled ones and other Areas' left out, never twice); /admin/settings lists them per Area as CC; with mail off the real mailer sends nothing and its log line lists every To and CC address, the same in test mode | 1 | P0 | Covered (unit attendanceDigest.test, digest-business-heads.spec, added 2026-11-18) |

### SHIFT: single-button shift flow (added 2026-10-08)

UI words: Shift start / Shift end / Full shift / Start only / End only. The database keeps
`morning` (start) and `evening` (end). Tests: `tests/regression/shift.spec.ts`.

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| SHIFT-01 | Pump End session before and after the gap | 409 "Shift end opens in X h Y min" before; after, the start closes as start only (`closed_by = pump`), `days_morning_only` +1, next photo is a new start | 1 | P0 | Covered |
| SHIFT-02 | End session with no open shift, or by a non-pump login | 409 "no open shift"; 403 for other roles | 1 | P0 | Covered |
| SHIFT-03 | Start late in the evening, end after midnight | End keeps the start's `session_date`; full shift | 1 | P0 | Covered |
| SHIFT-04 | Admin Split: a mistaken end (pump forgot to end yesterday) becomes today's start | Old start start only (`closed_by = admin`), new open start today, daily rows and yearly roll-up corrected, audited | 1 | P0 | Covered |
| SHIFT-05 | Split when the photo's day already has a start, or on a start row | Refused, nothing changes | 1 | P0 | Covered |
| SHIFT-06 | Admin Move to date | Start, end, attendance and finalization move together; occupied, future or bad dates refused; audited | 1 | P0 | Covered |
| SHIFT-07 | Admin End session | Open start closed at once (`closed_by = admin`), pump locked for the day; repeat or another pump's session refused; audited | 1 | P0 | Covered |
| SHIFT-08 | No end for 25 h | Lazy check on `/today` closes it with `closed_by = timeout` (same rule as the hourly sweep) | 1 | P0 | Covered |
| SHIFT-09 | Pump screen after a closed shift | `/today` returns `shift_outcome` `full` or `start_only` (with `shift_closed_by`); the page says "Shift ended (start only)" with a neutral badge, never "Shift complete" | 1 | P1 | Covered (bug found by LIVE-07, fixed 2026-10-08) |
| SHIFT-10 | Worker counts while a shift is still open | Vendor, plant manager, admin pump and person pages and the admin roll-up rebuild do not count an open shift's day as start only | 1 | P1 | Covered (vendor people page; same `shiftStillOpen` condition on the other pages) |
| SHIFT-11 | A failed photo blocks the shift | `/today` returns `state: failed` with `failed_session_id` for a failed start (was "Start shift" while submit refused) or a failed end (was a "full" shift); the pump page shows it with Retry after a reload; Retry clears it and an end retry reopens the start | 1 | P1 | Covered (bug found 2026-10-13 during the Mumbai live run, fixed same day) |

### LIVE: visual walk-through on a local stack (added 2026-10-08)

`tests/live/shift-live.e2e.ts` with `playwright.live.config.ts`. It runs against a running local
Docker stack with the real AI service, **existing** pumps, vendor and plant manager (no new accounts,
no data deleted), a faked camera fed from `tests/fixtures/group-e2e/photos`, and full-page
screenshots in `test-output/shift-live/<run>/`. Needs `LIVE_DATABASE_URL`, `LIVE_PASSWORD`, `LIVE_MANAGER_EMAIL` and
`LIVE_ADMIN_PASSWORD`; the pumps must have no shift in the last 3 days. Not part of the gate.

| ID | Scenario | Tier | Status |
|---|---|---|---|
| LIVE-01 | Shift start on a phone; photo and End session refused before 9 h (UI and API) | 2 | Covered |
| LIVE-02 | Admin sets a 1 min gap for testing | 2 | Covered |
| LIVE-03 | Shift end after the gap: full shift, third photo refused | 2 | Covered |
| LIVE-04 | Pump End session on a 20 h old start (Cancel does nothing, confirm closes it) | 2 | Covered |
| LIVE-05 | Admin Move to date | 2 | Covered |
| LIVE-06 | Mistaken end, admin Split | 2 | Covered |
| LIVE-07 | Refused Move, admin End session, cancelled Delete, audit rows | 2 | Covered |
| LIVE-08 | Cross-pump fraud: pump review wording, admin Confirm fraud and Not fraud | 2 | Covered |
| LIVE-09 | 25 h old start auto-closes | 2 | Covered |
| LIVE-10 | Vendor, plant manager and admin pages show Full shift / Start only / End only | 2 | Covered |
| LIVE-11 | Admin resets settings to production defaults | 2 | Covered |

### ADM (continued): admin delete and reset (added 2026-10-08)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| ADM-11 | Admin deletes a fraud-flagged session | Session, flags and new workers gone; audit row records the flag count; pump can submit again | 1 | P0 | Covered (fraud-review-admin.spec) |
| ADM-12 | Admin deletes a morning that has a paired evening | Both deleted; attendance rows and yearly roll-up reversed | 1 | P0 | Covered (fraud-review-admin.spec) |
| ADM-13 | Admin clears the test records of a pump | Each session stores whether test mode was on. Refused without the exact pump code, and refused when there is no test-mode shift. Deletes only test-mode shifts and the workers seen only in them; a genuine shift and its worker stay, a part-test part-genuine shift is kept whole (audited as `mixed_shifts_kept`), and the pump can submit again | 1 | P0 | Covered (fraud-review-admin.spec) |
| ADM-17 | Admin shift split | Admin Overview, Area plant cards, Area pump list and the Attendance page (metrics, day summary per pump, each worker, Status filter Start only) split workers into full shift, start only and end only, the same counts as the 9 am email | 1 | P1 | Covered (admin-shift-split.spec) |
| ADM-18 | Pump day by day | Admin pump page lists every day of the range newest first: a night shift end photo on the day it was sent, "counts for" the start day; a start ended from the pump; a real duplicate submit shows "Photo refused" with the reason; an Active day with nothing sent is light red; a pump login cannot open the page; 390 px no sideways scroll | 1 | P1 | Covered (pump-diary.spec) |
| ADM-16 | Plant manager and monitor pump lists | The plant manager's day checklist and Pumps page, and a monitor's Pumps page, list only pumps Active or Idle that day, each with that status; no status, Inactive and from-tomorrow pumps are left out. An Active pump with nobody counted: light red, under Needs a look; an Idle pump with nobody: not red, under No problems, "Idle, no work" (2026-11-25); home date "Wed, 25 Nov 2026" and the site name on the card; Pumps page cards (no sideways scroll) open the pump's day, whose back returns to Pumps; open fraud: light red with a red edge and "1 fraud" | 1 | P1 | Covered (manager-pump-list.spec) |
| ADM-19 | Plant manager pump day and back navigation | From Pumps today, tapping a pump opens Fix attendance whose back link says Pumps today and returns there; View attendance opens /plant-manager/pumps/[id] with who was counted (full / start only / end only) and the shift photos, its Fix attendance comes back to it, and its back link returns to Pumps today; an Idle pump with no photo says none is expected; another plant's manager gets 404; 390 px no sideways scroll | 1 | P1 | Covered (manager-pump-list.spec) |
| ADM-14 | Area and Plant pump lists | Only pumps Active or Idle today are listed, each with that status. A pump with no status, one set Inactive, and one Active only from tomorrow are left out; with none left the list says so. A pump with nobody counted today has a light red row, one with attendance does not | 1 | P1 | Covered (area-pump-list.spec) |
| ADM-15 | Fraud marked "not fraud" leaves every count (bug 2026-11-12: cleared flags still showed "2 fraud" on the Area and plant cards) | Area, Plant and pump cards, Overview, Insights, the plant manager checklist and the report count only open and confirmed flags (`countsAsFraud` in fraudCount.ts); an open flag still shows. A unit check fails on any new fraud count that leaves the rule out | 1 | P0 | Covered (area-pump-list.spec, unit fraudCount.test) |

### IMP: CSV import

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| IMP-01 | Valid pump/vendor CSV (the real `Pump Vendor.csv`) | Areas, plants, vendors and pumps created; credentials shown once | 1, 2 | P0 | Covered |
| IMP-02 | Re-import the same file | Idempotent: no duplicates, no password reset | 1 | P0 | Missing |
| IMP-03 | Bad rows: missing column, duplicate pump code, bad email, BOM, Windows line endings, extra spaces | Row-level errors; good rows not half-applied (all or nothing, or a clear per-row report) | 1 | P0 | Partial |
| IMP-04 | Plant manager CSV (`Plant Managers.csv`), unknown plant code | Clear error for the row | 1 | P1 | Missing |
| IMP-05 | 2,000-row file | Finishes within the request timeout | 4 | P2 | Missing |

### RPT: reporting, export, roll-ups

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| RPT-01 | Admin, vendor, Area and pump views give the same totals for the same day | Equal | 1, 2 | P0 | Covered |
| RPT-02 | Export (xlsx) rows equal the on-screen filtered list | Equal | 1, 2 | P0 | Covered |
| RPT-03 | Yearly rollup equals a recount from `daily_person_attendance` after a full scripted week (missed sessions, retries, merges, corrections) | Equal | 1 | P0 | Missing |
| RPT-04 | Date filters across month and year boundaries in IST | Correct days only | 1 | P1 | Partial |
| RPT-05 | Plant manager and admin attendance report (Read me, People, Daily, Shifts, Changes sheets) | Only the manager's plants; per-person full shift, start only and absent days match the scripted two days; admin report for the same pump agrees; other roles get 403 | 1 | P1 | Covered (reports.spec, added 2026-10-15). Vendor export still missing |

### LOC: shift start location check (location.spec)

Areas with `location_check_enabled` (Mumbai first) compare the operator's phone with the pump's latest GPS reading (`pump_locations`, copied every 5 min from the optimizer database by `worker/gpsFeed.js`). Logic: `src/lib/server/locationCheck.ts`.

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| LOC-01 | Area without the check | `location_status` NULL, no hold message | 1 | P0 | Covered (added 2026-10-19) |
| LOC-02 | Phone within 100 m of a fresh pump GPS reading | `ok`, distance stored, shift starts normally | 1 | P0 | Covered |
| LOC-03 | Too far / phone location not shared / no pump GPS / pump GPS older than 30 min | Each `pending` with its own `location_issue` and a hold message naming it; the shift still starts (open) | 1 | P0 | Covered |
| LOC-04 | Plant manager approves | While pending, both Excel files show the day marked (headcount: real count, amber, note, not in the average; attendance report: "Location pending", not counted); counted after approval; second decision 409 (bug 2026-10-23: the day was dropped and showed "-" = no photo) | 1 | P0 | Covered |
| LOC-05 | Plant manager rejects | Note required (400 without); the day is shown as rejected (headcount red, attendance report "Location rejected") and never counted | 1 | P0 | Covered |
| LOC-06 | Another plant's manager, anonymous email link | 404 for the other manager (page and action); anonymous gets 302 to login with `next=` | 1 | P0 | Covered |
| LOC-07 | Approval emails switched on at /admin/settings, a start held because the phone shared no location (asked at once; mail off: `MAIL_ENABLED` not true, nothing sent) | One email per decider, logged by the worker: the plant's plant manager and the Area's monitor (not a monitor of another Area, not a made-up login), asked once though two workers run, subject `Please decide: <pump> shift start, place not confirmed`, absolute `<origin>/location/<token>?do=approve` and `?do=reject` links, each person's own (bug once: `<origin>../../plant-manager/...`); `location_asked_at` set | 2 | P1 | Covered (changed 2026-11-18) |
| LOC-08 | Worker copies pump GPS from the optimizer feed (`dump.pump_events`, stand-in table in the test DB) | Matched by pump code (any case) or `gps_device_id`; blank coordinates and rows older than 2 h skipped; unknown ids logged; the copied reading lets a nearby shift start `ok` | 2 | P1 | Covered (added 2026-10-20) |
| LOC-11 | Test mode on, a shift start held for location (added 2026-10-26) | The worker logs the approval email as not sent (test mode), To the plant manager; the plant manager still sees the approval in the app. The fraud alert email for a fake photo is held back the same way in the worker (not covered: the spoof check is off in the gate) | 2 | P1 | Covered (location.spec) |
| LOC-12 | Approval emails left off (the default since 2026-10-31, switch at /admin/settings), a shift start held for location | The worker logs the approval email as not sent (switched off), To the plant manager; the shift still waits for approval (`location_status` pending) | 2 | P1 | Covered (location.spec) |
| LOC-13 | Shift card on the plant manager Attendance and admin pump pages (added 2026-11-03) | Each start and end photo with a phone position links to it on Google Maps; a photo without one says No location | 1 | P1 | Covered (location.spec) |
| LOC-14 | A pump keeps its login, its tracker reports under another pump's code; the admin set that name as its GPS provider id | The worker gives the feed position to the pump with the GPS provider id, never to the pump whose code is the same name | 2 | P1 | Covered (gps-provider-id.spec, added 2026-11-18) |
| LOC-15 | Admin sets, repeats and clears a pump's GPS provider id on /admin/pumps/[id]; a plant manager tries the same | The pump page shows where its GPS comes from (login unchanged), the last position Fresh or Too old with its age, positions in 24 h, and in red what happens next when there is none or it is too old; each change audited (`set_gps_device_id`, from/to), a repeat says No change, an id used by another pump refused (409), naming another pump's code says it loses those positions; non-admins refused; 390 px, no sideways scroll | 2 | P1 | Covered (gps-provider-id.spec, added 2026-11-18) |
| LOC-16 | Admin opens /admin/pump-gps; a new position arrives; a plant manager opens the page | Pumps by Area and plant, No GPS then Too old then Fresh, time and age, positions in 24 h, Google Maps link to the latest lat,lng in a new tab, chips and search filter (tracker name too); the page refreshes itself after a minute (not before) and on Refresh now with no reload; a plant manager is refused; no sideways scroll at 390 px | 2 | P1 | Covered (pump-gps-page.spec, added 2026-11-18) |
| LOC-17 | Admin ticks an area under Location check at /admin/settings (390 px), reloads, then unticks it | Saved message, kept after reload, audited `update_location_areas`; a far start in the ticked area waits (`pending`), after unticking a far start is not checked | `location.spec.ts` |
| LOC-18 | The email's Approve or Reject link opened on a phone (390 px) and a desktop (added 2026-11-18) | Opening decides nothing (still pending); Reject is preselected from `?do=reject` and needs a reason (server 400 without one); the photo is served only through the link; Approve from the page writes approved, the plant manager as decider and the note, logged `via: email`; opened again it says who decided with no buttons; the other person's link gets 409; a monitor removed from the Area sees "no longer yours" and no photo; a made-up token shows "This link does not work"; the email itself renders at 390 px with Approve and Reject buttons pointing at those links | `location.spec.ts` |
| LOC-19 | Hold set to 30 minutes at /admin/settings; a start 520 m from the pump GPS, then the pump reports a position about 30 m from the photo spot (added 2026-11-18) | Held with `location_ask_at` 30 min after the photo and not asked; the plant manager's Approvals shows it under Checking pump GPS (1), Waiting for you (0); the worker approves it by itself with the note `Cleared automatically: the pump GPS was N m from the photo spot at <time>`, no decider, no email; Approvals shows By the pump GPS; 500 minutes is refused, the setting audited `set_location_hold` | `location.spec.ts` |
| DIG-APPR | 9 am tracker of an Area with the location check (unit) | Under each pump: waiting for the plant manager, approved or rejected by whom; table per plant manager with waiting count and oldest day, a plant with no plant manager listed, nothing for an Area without waiting starts | `tests/unit/attendanceDigest.test.ts` |
| KER-01 | Kerala launch: every Kerala pump of the list (027) and its vendors sign in with the default password | All 26 pumps in Kerala, none disabled, each signs in and opens /pump; wrong password 401; vendors sign in | `kerala-launch.spec.ts` |
| KER-02 | Kerala plant managers (028), business managers (049) and business head (052) | Plant manager per plant (not KER-Thrissur 2), the BH on every mapped plant matched by code, nothing waiting, logins enabled, @rdc.in, no clash with admin or vendor | `kerala-launch.spec.ts` |
| KER-03 | A Kerala pump: PM sets Active, operator sends start and end with the default password | Full shift for 3 workers stored, no other pump changed, shows on the PM day list, BH pumps and admin Kerala page | `kerala-launch.spec.ts` |
| KER-04 | Admin ticks Kerala for the 9 am email; the sweep runs with mail off | Logged NOT sent: To admins, CC global list, BH and the 7 plant managers once each | `kerala-launch.spec.ts` |

### LINK: pump direct sign-in links (pump-links.spec, added 2026-11-05)

| ID | Scenario | Expected | Layer | Priority | Status |
|---|---|---|---|---|---|
| LINK-01 | Admin generates a link and it is opened on a phone | Signed in as that pump, sent to `/pump`; generating twice keeps the same link; other roles' pages stay refused | 1 | P0 | Covered |
| LINK-02 | Admin revokes the link | The link says it no longer works, a phone signed in with it is signed out at the next request, the pump's password still works, both changes are in `admin_audit_log`; a new link works and the old one stays dead | 1 | P0 | Covered |
| LINK-03 | Changed link, disabled pump, an admin opening the link | Refused with a message in Hindi and English, no session; the admin keeps their own session | 1 | P0 | Covered |
| LINK-04 | Who manages links, filter by Area | Plant manager 403, anonymous 302 to login; the Area filter lists only that Area's pumps | 1 | P0 | Covered |
| LINK-05 | Generate, copy and revoke in a 390 px browser | Works with nothing running off the side | 1 | P1 | Covered |
| LINK-06 | How long a link's sign-in lasts | No end date: the cookie is renewed on every page opened; it ends only on logout, on revoke (LINK-02) or when the pump is disabled; after logout the link signs in again | 1 | P0 | Covered |
| SRCH-01 | Typing in the search box of Pumps, Areas, Plants, Vendors, Pump status, Pump links and Logs | Results follow the typing with no Search button, the box keeps its text and focus, Clear empties it, filter dropdowns apply at once | 1 | P1 | Covered |

### BAK: kept copy of failed and fraud photos (photo-backup.spec)

| ID | Scenario | Expected | Tier | Priority | Status |
|---|---|---|---|---|---|
| BAK-01 | Photo processed cleanly | Copy saved on upload, row and file removed once processed | 1 | P0 | Covered (added 2026-10-21) |
| BAK-02 | AI fails every attempt, then the pump taps Retry | Copy kept as `failed` with the pump's reason and the technical error, byte for byte the upload; survives Retry (`session_id` NULL); admin and the plant's manager get 200, another plant's manager 404, the pump 403; listed only on the right pages | 1 | P0 | Covered |
| BAK-03 | Same face already at another pump in the Area | Copy kept as `fraud` | 1 | P0 | Covered |
| BAK-04 | Rejected upload (duplicate photo) | No copy saved | 1 | P1 | Covered |

### OPR: operator photo with every shift photo (operator.spec, added 2026-10-22)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| OPR-01 | Shift photo sent without the operator photo | 400 "Take the operator photo too.", no session stored | 1 | P0 | Covered (operator.spec) |
| OPR-02 | Operator not in the group photo | One extra person, `persons.is_operator` and the face evidence tagged, status API lists them as Operator and gives `operator_photo_url` | 1 | P0 | Covered (operator.spec) |
| OPR-03 | Operator also in the group photo | Counted once: that group face is tagged Operator, no extra person | 1 | P0 | Covered (operator.spec) |
| OPR-04 | Operator photo with no face | Session fails at once (1 attempt, no retries) with "No face was found in the operator photo" | 1 | P1 | Covered (operator.spec) |
| OPR-05 | Operator photo served, then resent | `?kind=operator` serves the exact bytes; the same operator photo again is 409; the group photo reused as operator photo is 400 | 1 | P1 | Covered (operator.spec) |

### LOG: central log (logs.spec, added 2026-10-22)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| LOG-01 | A photo fails in the worker | `system_logs` gets a worker error with the session and request id; /admin/logs searched by the request id shows it with the pump code | 1 | P1 | Covered (logs.spec) |
| LOG-02 | An unhandled app error (500) | Stored as an app error with its path and errorId; search finds it under errors, not under warnings | 1 | P1 | Covered (logs.spec) |
| LOG-03 | Pump or plant manager opens /admin/logs | 403 | 1 | P1 | Covered (logs.spec) |
| LOG-04 | Lines older than LOG_RETENTION_DAYS | Removed by the worker's hourly sweep (not covered: the sweep runs hourly) | 1 | P2 | Missing |
| NAV-01 | A pump sends a shift photo (added 2026-10-22) | Attendance badge (new since last visit) in the side navigation for the admin, the owning vendor and the plant manager; opening Attendance clears it for that user only | 1 | P1 | Covered (nav-badges.spec) |
| NAV-02 | Same person at two pumps in one Area | Red badge on admin Fraud flags and plant manager Approvals; the case listed on Approvals; both session-log rows red, each naming the other pump, refused face shown inline | 1 | P1 | Covered (nav-badges.spec) |
| NAV-03 | Admin clears a fraud case as not fraud | Badges drop it; rows no longer red; the face stays as a grey Cleared tile | 1 | P1 | Covered (nav-badges.spec) |
| NAV-04 | Fraud case between two vendors' pumps | Both vendors get a red Fraud badge and see the case on /vendor/fraud (read only); a third vendor in the same Area sees nothing | 1 | P1 | Covered (nav-badges.spec) |
| NAV-05 | User opens the fraud list (bug 2026-10-22: Approvals still showed 20 after viewing) | Every badge counts what is new since that user last opened its page: opening plant manager Approvals, vendor Fraud or admin Fraud flags clears it while the cases stay listed; a new case shows 1 | 1 | P1 | Covered (nav-badges.spec) |
| NAV-06 | Plant manager or vendor opens a fraud case | Side-by-side page: counted-first pump and refused pump, each with face, IST photo date and time, shift and vendor; group photo only for the manager's own plants; 404 for anyone without a pump in the pair | 1 | P1 | Covered (nav-badges.spec) |

### NAME, CORR, UI-10: worker names, manual fixes, faces on click (names-corrections.spec, added 2026-10-22)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| NAME-01 | Pump completes a photo with unnamed workers (migration 033) | 422 with the unnamed ids until every worker has a usable name (2 to 60 letters, Hindi allowed, spaces tidied); then 200, `named_by = pump`; the next photo of the same workers shows the names and needs none | 1 | P0 | Covered |
| NAME-02 | Same name twice at one pump (changed 2026-10-28) | Accepted: a second worker, or two new faces in one photo, may take a name already used at the pump (any case); each keeps its own worker number (#N, shown beside the name), and an admin rename to a used name succeeds. Migration 041 dropped the unique-name index | 1 | P1 | Covered (names-corrections.spec) |
| NAME-03 | Vendor or admin corrects a name | Vendor renames its own worker, another vendor gets 404; admin rename sets `named_by = admin` and writes `rename_person` with from/to to `admin_audit_log` | 1 | P1 | Covered |
| RPT-06 | Vendor downloads the attendance report | `/vendor/attendance/export` holds only the vendor's pumps with the Name column; headcount works; plant manager and pump get 403 | 1 | P1 | Covered |
| CORR-01 | Pump missed the shift start, so the day shows "Start only" | Plant manager opens Fix attendance from the session log, marks start and end present with a reason (required); day becomes full; correction stored with `corrected_by_manager_id`; another plant's manager gets 404 | 1 | P0 | Covered |
| CORR-02 | Admin marks both halves on a day with one photo | Saved (the old rule wanted a photo of each type), correction stored with the admin | 1 | P1 | Covered |
| UI-11 | Session log rows (added 2026-10-22) | One numbered row per shift (pump + date) with Shift start and Shift end side by side (stacked on a phone); the date is a heading shown once per day; status in plain words | 1 | P1 | Covered (names-corrections.spec) |
| UI-12 | Admin pump session log (added 2026-10-22) | Same shift rows as the plant manager log; each photo keeps Delete / reset and Fix shift, Fix attendance opens the admin correction; the page renders with a pager (more than 25 workers) instead of a 500 from reading `window` on the server | 1 | P1 | Covered (names-corrections.spec) |
| UI-10 | Session log faces | Fraud faces inline, each naming the matched worker (number or name), five tiles per row then scroll; counted workers are name chips, their face served by `/api/attendance/face/[id]` (and People pages by `/api/persons/[id]/face`) only to users who can see the pump, 404 otherwise | 1 | P1 | Covered |

### PATH: sub-path hosting (BASE_PATH)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| PATH-01 | Build with `BASE_PATH=/pump-attendance`: every page, link, form action, fetch, photo URL and CSV template stays under the prefix | No request leaves the prefix (crawl all links as each role) | 2 | P0 | Partial (manual curl run on 2026-10-08) |
| PATH-02 | Role guards still apply with the prefix | Same as RBAC-01 | 1 | P0 | Partial (manual) |
| PATH-03 | Cookies scoped to the prefix | `Path=/pump-attendance` | 1 | P1 | Partial (manual) |
| PATH-04 | Root build (empty `BASE_PATH`) unchanged | As before | 1 | P0 | Partial (manual) |
| PATH-05 | Invalid `BASE_PATH` (`pump`, `/pump/`) | Build fails with a clear message | 0 | P2 | Missing |
| PATH-06 | Pump review shows the submitted group photo (bug 2026-10-21: under `/pump-attendance` the image hit `/api/...` and nginx 404) | `photo_url` from the status API is an absolute path, not `resolve()`'s endpoint-relative `../../../api/...`, and serves the JPEG | 1 | P0 | Covered (attendance.spec) |
| PATH-07 | Server-built photo URLs (location approval, plant manager attendance, admin pump page) keep BASE_PATH (bug 2026-10-21: approval photo broken under `/pump-attendance`) | `paths.relative: false` makes `resolve()` absolute; each page's `__data.json` holds `/api/attendance/photo/<id>` with no `../`, and the photo serves | 1 | P0 | Covered (attendance.spec) |

### OPS: deploy, health, data safety

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| OPS-01 | Fresh database: `init.sql` + all migrations | Schema identical to an upgraded database (diff `pg_dump --schema-only`) | 1 | P0 | Missing |
| OPS-02 | Run migrations twice | No error, no change | 1 | P0 | Missing |
| OPS-03 | `/api/health` with each dependency down (DB, AI, worker) | 503 and names the failed part | 1 | P0 | Missing |
| OPS-04 | Deploy a release that fails its health check | Automatic rollback; previous version serving | Manual drill | P0 | Missing |
| OPS-05 | Backup then restore into a scratch database | Row counts and photo files match | Manual drill | P0 | Missing (`restore-drill.sh` exists) |
| OPS-06 | Server `deploy.sh` when the server copy has local edits or has diverged from `origin/main` | Refuses, nothing changes | 0 | P0 | Missing |
| OPS-07 | App starts without `JWT_SECRET` or with a short one | Fails fast with a clear message | 1 | P1 | Missing |
| OPS-08 | Logs contain no passwords, tokens or photo bytes | grep of logs after a Tier 1 run | 1 | P1 | Missing |
| OPS-09 | Page response headers fit nginx (bug 2026-11-13: a monitor's Attendance page gave 502 Bad Gateway) | No SvelteKit `link` preload header; every page's headers under 4 KB (monitor and admin pages) | 1 | P0 | Covered (response-headers.spec) |

### UI: browser behaviour per role

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| UI-01 | Pump page states: morning, waiting, evening, locked, review, failed, disabled | Correct text and button state for each | 2 | P0 | Covered |
| UI-02 | Pump page at 360 px on a low-end Android profile: camera capture, gallery pick, cancel, upload progress | Usable, no zoom on inputs | 2 | P0 | Partial |
| UI-03 | Network drops during upload | Clear retry message; selected photo kept | 2 | P1 | Missing |
| UI-04 | Every admin, vendor and plant manager page renders with no console errors and no 500 | As stated | 2 | P0 | Covered (`ui-redesign`, `interactive-ui-audit`) |
| UI-05 | Empty states (new vendor with no pumps; day with no attendance) | Helpful message, no crash | 2 | P1 | Partial |
| UI-06 | Accessibility (axe) on login, pump and admin home | No serious violations | 2 | P1 | Covered |
| UI-07 | Session expires while a page is open, then the user clicks an action | Sent to login, no silent failure | 2 | P2 | Missing |
| UI-08 | Pump language | English by default (since 2026-12-29), the toggle switches to Hindi and is remembered after a reload; an Area ticked for Hindi opens in Hindi; new Areas default to English; the operator link opens in English | 1 | P1 | Covered (pump-language.spec) |
| UI-13 | Pump first sign-in guide (added 2026-10-23) | A new pump's first visit opens a 4-step animated guide, word for word as the user wrote it on 2026-10-27 (1 operator photo, 2 all members photo, 3 send the photos and write the names, 4 close the shift after 9 hours), each step showing the button it names and the footer "Any problem? Tap Help"; a second test walks all 4 steps in Hindi and English at 390 px, checks every title, text, button and footer exactly, that nothing runs off the side, and saves a screenshot of each. It closes at any step with the X or Escape (since 2026-11-05: it could not be closed on first sign-in and opened on every visit); हिंदी / English switch on every step; closing or finishing it once sets `pumps.guide_done_at`, after which it does not open by itself and only the Help button reopens it. Pumps with attendance before migration 037 count as done | 1 | P1 | Covered (pump-guide.spec) |
| UI-14 | Dates are DD-MM-YYYY everywhere (added 2026-10-26) | Screens, Excel reports and emails show dates as DD-MM-YYYY in India time; no source file formats a date another way (no `DD Mon`, `MMM`, `toLocaleString`, `Intl.DateTimeFormat`); the pump screen shows the date bold at the top right, labelled Today (or Shift date) and the weekday | 1 | P1 | Covered (date-format.spec, nav-badges.spec) |
| UI-15 | Plant manager attendance calendar (added 2026-10-26) | The plant manager's Attendance page shows the person-by-day calendar (P / M / E / -) for every person of their own pumps, with a pump filter; for one pump the rows and letters are exactly the admin pump page's (one shared source, `personDayStatuses`); a pump of another plant in the filter is ignored | 1 | P1 | Covered (pm-calendar.spec) |
| UI-16 | Admin Pumps page with search (added 2026-10-26) | Pumps is in the admin side menu; the list searches pump code (any case), login, plant, area and vendor, shows the match count, an empty state when nothing matches, and every pump code opens its admin pump page (calendar, session log, Clear test records). Each row has Reset password next to Status (the only admin place to reset a pump). | 1 | P1 | Covered (admin-pumps.spec) |
| UI-17 | Admin Vendors search (added 2026-10-26) | Search by vendor name, area or login shows only matching vendors with "N of M logins"; no match says so; the New pump form still lists every vendor | 1 | P2 | Covered (admin-pumps.spec) |
| UI-18 | Pump-wise workers by shift on plant manager Attendance (added 2026-11-25) | A monitor (Area given, no plant of its own) sees per pump and day how many workers had a full shift, a start only and an end only ("Shift on" above a start still waiting for its end, "-" for no attendance), all three counts in every cell with a 0 in red, a day where all had a full shift tinted, and the same three added up per pump for the range under the pump code; phone width, no sideways scroll | 1 | P1 | Covered (pm-calendar.spec) |
| UI-19 | Back link returns to the previous page (added 2026-11-26) | Admin opens a pump from Pumps: the back link reads "Pumps", survives a reload and goes back there with its search kept; the same pump page opened directly falls back to "Attendance records" | 1 | P2 | Covered (pm-calendar.spec) |
| UI-20 | Attendance filters narrow Plant then Pump (added 2026-11-26) | Plant manager: the Plant filter shows even with one plant, picking a plant leaves only its pumps in Pump and is kept after the page applies it; admin: Area narrows Plant and Pump, Plant narrows Pump, changing a level clears the ones under it; phone width | 1 | P2 | Covered (pm-calendar.spec) |
| UI-09 | Session log with five workers (added 2026-10-22) | Every worker shown inline by name (a chip; the face opens on click, UI-10) next to View group, in a fixed-height scroll area; no fold-out list; plant manager Attendance has no Person records table | 1 | P1 | Covered (nav-badges.spec) |

### REM: shift end reminders (shift-reminders.spec, added 2026-10-26)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| REM-01 | Pump phone allows notifications, shift start taken, no shift end | Chrome's recommended flow (since 2026-10-27): signing in never asks (any role); a pump phone that has not answered sees an Enable notifications sheet with a short explanation before the guide, and only its button opens the browser's question (a tap elsewhere asks nothing); no answer keeps the button, Not now lets the guide through; the subscription is saved only once allowed (decisions unit tested in tests/unit/pushReminders.test.ts); on http or an unsupported browser the card says why instead of hiding; the phone's push address is saved (https only, internal addresses refused, admin gets 403); the moment the evening gap (9 hours) has passed the worker sends the first reminder, then one every 15 minutes while the end is still missing, 4 at most (never a fifth); a phone the push service answers 404/410 for is removed; a shift that already ended gets nothing | 1 | P1 | Covered (shift-reminders.spec) |
| REM-02 | End to end in a 390 px browser (added 2026-10-26) | A new pump phone signs in on the login page (not asked), sees Enable notifications before the guide, taps it, allows, its subscription is saved for the pump and the guide follows; after the shift start nothing comes before 9 hours; each of the 4 reminders reaches the push service on time, VAPID-signed and aes128gcm-encrypted, decrypts to the right Hindi/English words (Time to end the shift, Reminder 2 of 4 ..., Last reminder), and the app's service worker shows it as one notification per shift that opens the pump screen; never a fifth. Screenshots of each step are saved with the test | 1 | P1 | Covered (shift-reminders.spec) |
| APP-01 | RDC logo and app icons (added 2026-10-27) | The RDC truck is the browser tab icon (32/48/96 PNG, no Svelte favicon), the sign-in mark and the pump header mark (loads, header fits 390 px); the manifest (RDC Pump Attendance, opens /pump) has the 192, 512 and maskable icons plus the iPhone icon and the notification badge, all served as PNG; reminders carry the icon and badge. No install card on a computer | 1 | P2 | Covered (pump-install.spec) |
| APP-02 | Put the app on your phone (added 2026-12-28) | A phone opening the pump screen in a browser tab sees the install card: the browser menu steps on Android (Chrome's own button once it offers one), the Share steps on iPhone; fits 390 px; Later hides it and it stays hidden after a reload in that tab. A face sign-in's pump screen points at the operator app (OSI-01) | 1 | P2 | Covered (pump-install.spec) |
| FIX-06 | Admin removes a worker (added 2026-10-27) | Remove worker on /admin/persons/[id] (confirm first) deletes that worker, anyone merged into them, and their faces, days, yearly totals, evidence, flags and merge history in one transaction; the other workers in the same photo and the photo itself stay; audited (`remove_worker` with what was deleted); the page then 404s | 1 | P1 | Covered (remove-worker.spec) |
| SAME-01 | Same people at start and end (added 2026-10-29, reworked same day) | When a shift's end has workers not seen at the start, Fix attendance (admin and plant manager) shows "Same people?" at the top; the shift card itself has no badge, only Fix attendance (removed 2026-10-29). One question per new face at the end, "Who is this from the shift start?", with the start faces to tap (the likeliest first, marked Looks alike and picked already: same name first, else face score >= 0.15) and "Someone new". A start face picked for another new face moves there. Save does a real merge per pair (mergeWorkers: days ORed, faces into the kept gallery, merge log with admin or plant manager, undo on the worker page), the day becomes a full shift, audited once (`merge_same_people`). A plant manager of another plant is refused | 1 | P1 | Covered (same-people.spec) |
| FIX-01 | Plant manager fixes attendance like the admin (added 2026-10-29) | One shared Fix attendance page (`fixAttendance.ts`, `FixAttendance.svelte`) for admin and plant manager. The plant manager renames a worker under the row (named_by `plant-manager`), marks a worker counted twice and undoes it (`resolved_by_manager_id`, migration 043), adds a worker the camera missed (audited with the manager in `by`). The face popup on the shift card (`POST /api/persons/[id]/name`) and the People page rename too. Another plant's manager gets 404 on the page and a failure on every action and the rename API. Screenshots at 390 and 1440, no sideways scroll | 1 | P1 | Covered (pm-fix-attendance.spec) |

### REG: missed day regularisation (regularisation.spec, added 2026-11-07)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| REG-01 | Pump asks, business manager approves by email link | The pump lists its missed days (past Active/Idle days, no photo, never today) with the crew; Send makes a pending request; the email is logged (mail off) to the plant's business manager with a signed link; opening the link decides nothing; Approve writes the ticked workers into daily_person_attendance (regularisation_id), the 9 am email counts them and labels the pump Regularised; the link then says settled, a second approve and a tampered link fail | 1 | P1 | Covered |
| REG-02 | Business manager rejects | Reject with a reason (Other needs a note); nothing counted; the pump sees the reason; the day can be asked again | 1 | P1 | Covered |
| REG-03 | Which days | Today, a day before the first status row, an Inactive stretch and a day with a photo are refused; workers of another pump, no workers, Other without a note are refused; one open request per day; only the asking pump can withdraw | 1 | P1 | Covered |
| REG-04 | No business manager, admin decides | The email goes to the admins; admin approves in /admin/regularisations and undoes it (audited, counts removed, day open again); an admin's own request is approved at once | 1 | P1 | Covered |
| REG-05 | Who decides (migration 055) | A plant with no business manager: the pump's request is emailed to its plant manager only (not admins, not the business head), who decides in the app or on the link page, recorded as plant_manager. A plant manager cannot apply (no form, no checklist link, server refuses). REG-05b: with a business manager only they are emailed and decide; the plant manager sees it read only; a business-manager-only login lands on Missed days and every other change is 403 | 1 | P1 | Covered |
| REG-06 | Photo arrived after the request | Approve is refused, request stays pending | 1 | P2 | Covered |
| REG-07 | Reminders | The worker logs a reminder to the business manager after 24 h and again every 3 days while pending (not sooner, not once it is no longer pending), and one to the admins after 48 h, never twice | 1 | P1 | Covered |
| REG-08 | Missed day push | A pump phone with notifications is pushed once a day about its missed days | 1 | P2 | Covered |
| REG-09 | Phone screens at 390 px | Card, why, who (all ticked, tap to untick), check and send, waiting, the decision link page, approved; no sideways scroll; screenshots saved | 1 | P1 | Covered |
| REG-10 | Admin pages at 390 px | Missed days and Business managers (give a plant to a new business manager, remove one: flag cleared, sign-in stopped, plants back to the admins) | 1 | P2 | Covered |
| REG-11 | Who can be selected | Only workers still on the pump with a real photo attendance there; archived, never-attended and only-regularised workers refused by the server | 1 | P0 | Covered |
| REG-12 | Calendar states | Each state from real data; the calendar and the apply check agree; today, open shift and Inactive cannot be applied for | 1 | P0 | Covered |
| REG-13 | Half day approve and undo | Only workers missing a half offered; approval completes them; undo removes only the added half and keeps the real photo | 1 | P0 | Covered |
| REG-14 | Half arrives before approval | That worker skipped; nothing left to add is refused and stays pending | 1 | P1 | Covered |
| REG-15 | Approver sees the half | Email and decision page name which half each worker is missing | 1 | P1 | Covered |
| REG-16 | Operator applies at 390 px | Calendar, light red day, three steps, waiting after reload; half stored | 1 | P0 | Covered |
| REG-17 | Admin applies on the calendar | Pump picker, date, form; the day counts at once and survives reload | 1 | P1 | Covered |
| REG-18 | Plant manager calendar at 390 px | Own pumps only, a foreign pump falls back; the calendar shows the day but no apply form, the hint says the operator applies on the pump screen | 1 | P1 | Covered |
| REG-19 | Escalation decided on the admin Overview | Requests pending over 48 h show above Today at 390 px, oldest first, with waiting days, the business manager who has not decided, reason and workers; admin approves one and rejects one there (decided_by_role admin); a 3 h old request is not shown | 1 | P1 | Covered (regularisation-escalation.spec) |
| REG-20 | Pump note and voice note | At 390 px the why step shows the text box before a reason is picked; tap starts recording, Next is off while recording, tap stops and a preview plays; voice and note are stored; a note on a listed reason is stored; a refused microphone says so and a written note is enough; nothing in the sheet reaches past the screen | 1 | P1 | Covered (regularisation-voice.spec) |

### PWD: forgot password and resets (added 2026-10-22)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| PWD-01 | Forgot password by email link (mail off, link read from the log) | Link `<origin>/reset-password?token=` logged to the account email; a typo in the confirmation keeps the link; saving signs in with the new password only; the link then shows "no longer works" and refuses a second use (410); logged in `password_reset_log` | 1 | P0 | Covered (password-reset.spec) |
| PWD-02 | Unknown email | Same "Check your email" answer and help, no email | 1 | P0 | Covered (password-reset.spec) |
| PWD-03 | System login ending in `.rdc` (no mailbox) | Vendor `.rdc`: "Ask for a reset", plant manager or admin; `@pumps.rdc`: "Ask your plant manager"; no link created | 1 | P1 | Covered (password-reset.spec) |
| PWD-04 | Expired or made-up link | "This link no longer works", reset refused, old password still works | 1 | P0 | Covered (password-reset.spec) |
| PWD-05 | Plant manager resets a pump password | Own plant: reset to the default password (`Test1234!`, the old one stops working), the pump must change it at sign-in, logged; another plant's pump: 404, unchanged | 1 | P0 | Covered (password-reset.spec) |
| PWD-06 | Admin resets a plant manager password | Back to the starting password `Test1234!` (since 2026-11-25), change forced at sign-in; any open email link stops working | 1 | P1 | Covered (password-reset.spec) |
| PWD-07 | Pump login with a real-looking address (added 2026-10-23) | The form says pump logins are reset by the plant manager; submitting the pump's address answers "Ask your plant manager", no link is created or logged | 1 | P0 | Covered (password-reset.spec) |
| PWD-08 | Sign-in page with a pump login typed (added 2026-10-26) | The "Forgot password?" link disappears and a note says to ask the plant manager; any other address shows the link again | 1 | P1 | Covered (password-reset.spec) |
| PWD-09 | Admin resets a vendor (Vendors page) or a pump (Pumps page) password (added 2026-10-26) | Back to the default password `Test1234!`, shown on the page; the old password stops working; change forced at sign-in | 1 | P0 | Covered (password-reset.spec) |
| PWD-10 | A plant manager signs in with the starting password and no change flag (as migration 059 leaves a Google-only login) (added 2026-11-25) | Change forced at once (every other page 403); choosing `Test1234!` again is refused; the new password works and the starting one stops working | 1 | P0 | Covered (password-reset.spec) |

### GANG: pump gangs, phase 1 (gangs.spec, added 2026-11-23; unit rules in tests/unit/gangs.test.ts)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| GANG-01 | Area with gangs off | No gang on any shift (slot 1), today API says 1 gang, no Gangs sheet in the headcount workbook, no By gang toggle and no Gangs link: exactly the behaviour before gangs | 1 | P0 | Covered |
| GANG-02 | One-gang pump | Same numbers as before (3 full); the gang starts from the first shift photo (source session, first pump); Headcount sheet cell = Gangs sheet cell, Difference 0 | 1 | P0 | Covered |
| GANG-04 | Gang ends its shift at the next pump (gangs + location check on) | The start near the pump is checked and counts; the end sent 520 m away is not checked (no location status, nothing asked), pairs at once, 3 full shifts; nothing on the plant manager's Approvals; Gangs sheet cell 3, not amber; gang page shows nothing waiting. User decision 2026-11-23: only the start is checked | 1 | P0 | Covered |
| GANG-05 | Two gangs at one pump | Plant manager ticks 2 gangs for today; pump screen shows the running shift and New gang starting; with two gangs to choose from no photo step shows until one is picked, then only that gang stays (Change gang brings both back) (2026-11-25) (390 screenshot); second start = slot 2, a different gang; once both ends are open only the two shift cards show; a wrong tap (gang B's faces on gang A's card) ends gang B, then gang A ends; 5 full shifts | 1 | P0 | Covered |
| GANG-06/07 | Gang moves pumps the same day, fraud check off then on | Same gang at both pumps, no fraud flag, 3 full at each pump, 3 distinct workers; Gangs sheet: gang 3, at P1 3, at P2 3, All gangs 3, Pump sheet 6, Difference 3; 9 am email gang line names the other pump; By gang grid (390 and 1440). Fraud switch on: the same crew at a third pump is flagged | 1 | P0 | Covered |
| GANG-08 | Shift counted for the wrong gang | Move to a new gang moves start and end, audited `move_shift_gang` (target = the start), attendance unchanged; gang page lists the operator as a member so members = headcount (screenshots 1440 and 390) | 1 | P1 | Covered |
| GANG-09 | Close-call face at another pump | Similarity between the match threshold and the clear-link bar makes one "Same person?" question, shown to the plant manager only once the pump approved the photo (390 and 1440); Same person links both to one area worker, question closed | 1 | P1 | Covered |
| GANG-10 | Admin switches | Gangs per Area and the same-day fraud check saved and audited (`update_gang_areas`, `set_same_day_fraud`), state shown on /admin/settings | 1 | P1 | Covered |
| OPL-01 | Existing operator, 3 shifts | Registered automatically at that pump, not after 2; the pump session and its ID and password still work | 1 | P1 | Covered |
| OPL-02 | Manager adds an operator | Only at their own pumps; no face, two faces or a bad name registers nobody; the same person twice is refused; a pump login cannot open the photo | 1 | P1 | Covered |
| OPL-03 | Operator of another plant | Cannot be moved, renamed, removed or seen by id; moved only with their photo; a clear match cannot be added as a second record; move kept in history | 1 | P1 | Covered |
| OPL-04 | Unclear face, removed operator | A close call asks same or different; a removed operator comes back as the same record; all audited | 1 | P1 | Covered |
| OPL-05 | Operator sends from another pump | Flagged first on the new pump's manager's list, moved with one tap (390) | 1 | P1 | Covered |
| OPL-06 | Operators page | Add, question with both photos, change pump, name, remove at 390; admin list at 1280; a monitor without plants is sent to Attendance | 1 | P1 | Covered |
| USR-01 | Users page | Every login with role, plant and Area, password state (Default password, Own password) and last sign-in; filters by role, Area and default password; no password ever shown (390) | 1 | P1 | Covered |
| USR-02 | Sign in as a pump | Opens the pump screen with the testing bar and the pump header visible, admin pages refused (403), audited sign_in_as, pump last sign-in untouched, Back to admin returns, again as often as needed (390) | 1 | P1 | Covered |
| USR-03 | Sign in as a plant manager | Their home with the testing bar; Sign out goes back to the admin Users page (390) | 1 | P1 | Covered |
| USR-04 | Who can sign in as | Never as an admin or a disabled login; a pump gets 403; nothing audited | 1 | P1 | Covered |
| USR-05 | Testing never takes the pump phone | A push subscription sent while testing as a pump is not saved | 1 | P1 | Covered |
| OSI-01 | Face sign-in only where switched on | A registered operator's photo opens nothing while the Area is off; once on, the largest face opens their pump, `/operator` goes on to `/pump`, last sign-in is kept; the pump login is unchanged | 1 | P0 | Covered |
| OSI-02 | Never a guess | Two operators with the same face: "one more photo", nothing opens; an unknown face and a photo with no face open nothing | 1 | P0 | Covered |
| OSI-03 | Moves follow the operator | A start sent by face records the operator; the plant manager's move keeps them at the old pump while that start is open, then the same phone opens the new pump; both moves in the history | 1 | P0 | Covered |
| OSI-04 | Ending a face sign-in | Sign out phone, switching the Area off and Remove each end it; the face signs in again after Sign out phone; the pump's own login stays | 1 | P0 | Covered |
| OSI-05 | New operator's request | An unknown face picks its plant from the list (names and Areas only, nearest first with km when the phone gives its position); only that plant's plant managers see and decide it, never an admin (not listed, approve refused); approved, the waiting phone opens the pump once with its secret, then the face signs in by itself | 1 | P1 | Covered |
| OSI-06 | Plant needed, turned down | Only plants with a plant manager in an Area with face sign-in on are listed; no plant, a switched-off Area or an unmanaged plant is refused ("Choose your plant."); a turned-down request shows its reason on the phone | 1 | P1 | Covered |
| OSI-07 | New person acting as operator | A stand-in in the operator photo of a pump with operators is listed; Register makes them an operator whose face then signs in | 1 | P1 | Covered |
| OSI-08 | Guessing is slowed down | 12 unknown faces from one phone in 15 minutes, then refused; another phone is not | 1 | P1 | Covered |
| OSI-09 | Operator link at 390 | Start (with the install steps before any sign-in), unknown, register with the plant search list (Send waits for a plant), waiting; the plant manager approves on their phone; the waiting phone shows Install app and opens attendance with the operator's face on top | 1 | P0 | Covered |
| OSI-10 | Wrong plant fixed | A plant manager sends a request on to another listed plant (not to an unlisted one, not someone else's request); the phone's waiting answer names the new plant; the new plant registers it at any pump of the Area (another Area refused); Change pump reaches every pump of the Area; Add stays with own pumps; a withdrawn request disappears | 1 | P1 | Covered |
| OSI-11 | Wrong plant at 390 | Request card: the Area's pumps grouped by plant, Not our plant with the plant search, sent on; Move them here opens the photo step with its explanation; the phone waits naming the plant, Wrong plant? Change it goes back to the plant list and takes the request back | 1 | P2 | Covered |
| OSI-12 | Front camera | Take my photo opens the front camera in the page (shutter ready), the photo shows at once after the shutter (also on the could-not-check screen); a phone whose camera is refused says so and the next tap opens the phone's picker | 1 | P2 | Covered |

### ACC: model accuracy (Tier 3, existing gate)

| ID | Scenario | Expected | Tier | Pri | Status |
|---|---|---|---|---|---|
| ACC-01 | Golden small-group corpus at the configured threshold | Meets the approval targets in `FaceAttendanceEvaluationApprovalSystem.md` | 3 | P0 when matching changes | Covered |
| ACC-02 | Compressed (WhatsApp-quality) photos | Match rate reported; known weak point (`Bugs/MajorBugs.md`) | 3 | P1 | Partial |
| ACC-03 | Real site photos (dim light, helmets, side faces), collected in the pilot | Baseline recorded, then tracked | 3 | P1 | Missing |

---

## 3. Build order

Done on 2026-10-08: step 1 (stub AI service, harness, runner `scripts/run-regression.mjs`), the P0 AUTH/RBAC/SUB/PAIR/FRD/REV scenarios, and step 3 (`deploy.sh` runs `npm run test:regression`). A mutation check confirmed the suite goes red when the old fraud scope and the old pump retry rule are put back (FRD-03/05/06, FRD-07 and REV-06 fail).

1. **Stub AI service** (`tests/stub-ai/server.mjs`, about 80 lines) and the Tier 1 harness: run-id fixtures, login helper, `waitForSession()`, clock back-dating, cleanup.
2. **P0 scenarios marked Missing or RED in AUTH, RBAC, SUB, PAIR, FRD and REV.** These guard money and fraud. The RED ones confirm the audit blockers; fix those blockers next.
3. Wire `npm run test:regression` into `DEPLOY_CHECKS` in `scripts/deploy.sh` (needs a disposable Postgres locally: `docker compose -p fa-test up -d postgres`).
4. OPS-01 to OPS-03, then RPT-03 (the full-week ledger check, which catches most rollup bugs at once).
5. Fill in P1 and P2.

## 4. Rules that keep this useful

- A bug fix without a scenario ID is not done. Put the ID in the commit message (`fix(pairing): PAIR-07 ...`).
- RED tests are marked `test.fail()` with the scenario ID, so the suite stays green while still recording the bug. When the fix lands, `test.fail()` starts failing (because the test now passes), which forces you to flip it.
- Never weaken an expectation to make a test pass. Change it only together with a product decision recorded in this file.
- Tier 3 runs whenever the threshold, model or matching SQL changes. Record its result in the commit message.
