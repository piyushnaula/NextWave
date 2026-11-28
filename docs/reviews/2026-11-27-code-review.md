# NextWave code review — 27 Nov 2026

Scope: all of `apps/api/src` (~16,000 lines), `apps/web/src` (~22,000 lines), `packages/*`, the Prisma
schema and migrations, and `infra/` (Docker, nginx, scripts). Read-only: no code was changed.

## How to read this

Seven reviewers each read one area in full. Every finding below was then checked again against the code.

- **Proven** — reproduced by running it.
- **Confirmed** — I read the cited code myself and the defect is there.
- **Traced** — the reviewer traced it in code; I did not independently re-read every cited line. Treat as
  very likely, and reproduce before fixing.

Severity is about impact on a real campus deployment, not about how hard the fix is.
"Since design 09" marks items that involve the staff-accounts change made today.

Counts: 9 high, 37 medium, 20 low. Nothing here was fixed.

---

## High

### H1. Rejecting a real pending sign-up always fails — Proven
- **Where:** `apps/api/src/modules/admin/users-admin.service.ts` (`decide`, REJECT branch);
  `prisma/migrations/20261021201953_init/migration.sql:1174,1196-1202`.
- **Problem:** a pending sign-up writes an audit row with `actor_id = user.id`. The foreign key is
  `ON DELETE SET NULL`, and the append-only trigger blocks every UPDATE on `audit_logs`. So
  `user.delete` raises `audit_logs is append-only` and the whole transaction rolls back.
- **Proof:** in `nextwave_test`, insert org → user → audit row → `DELETE FROM users` gives
  `ERROR: audit_logs is append-only` (run inside a rolled-back transaction).
- **Effect:** the admin gets a 500, the person stays PENDING, and that email can never sign up again.
  The existing test passes only because it inserts the pending user directly, with no audit row.
- **Fix:** stop hard-deleting. Add a `REJECTED` status (and let sign-up reuse a rejected email), or write
  sign-up audit rows with `actorId: null` and `entityId: user.id`. Add a test that goes
  `signup/verify` → REJECT.

### H2. Email codes (OTP) can be brute-forced — Confirmed
- **Where:** `apps/api/src/modules/auth/otp.service.ts:44-69, 81-108`; `auth.service.ts` (`resetStart`).
- **Problem:** the wrong-try counter lives on the challenge row, and `issue()` replaces the row with
  `attempts = 0`. `password-reset/start` is public and stores the caller's chosen password. The verify
  endpoints have no per-IP limit, and `verify()` is read → compare → increment, so parallel guesses
  are all compared before the lock is set.
- **Effect:** an attacker asks for a reset on a victim's email with their own password, guesses 4 codes,
  waits 60 s, repeats. The lockout never fires. A hit takes over the account.
- **Fix:** keep a Redis failure counter per `(purpose, email)` that survives re-issue; cap issues per
  email per hour; rate-limit verify per IP; reserve the attempt atomically
  (`updateMany where attempts < max … increment`) before comparing.

### H3. Uploaded files can be served as a different type — Confirmed
- **Where:** `apps/api/src/storage/storage.service.ts:61-76`; `modules/media/media.service.ts:75-110`.
- **Problem:** the S3 presigner removes `content-type` from the signature
  (`@aws-sdk/s3-request-presigner/dist-cjs/index.js:47`), so the uploader picks any Content-Type.
  `complete()` checks size and the first bytes only. The download link sets `inline` from the database
  type but never forces the response type, so storage serves what the uploader set.
- **Effect:** a file with PNG magic bytes followed by a script, uploaded as `text/html`, passes
  verification and opens inline as HTML on the storage origin.
- **Fix:** pass `ResponseContentType` (the database MIME type) on every GET; allow `inline` only for a
  short allow-list; reject in `complete()` when the stored Content-Type differs; sign the header with
  `signableHeaders: new Set(['content-type'])`.

### H4. A verified upload can be overwritten afterwards — Confirmed
- **Where:** same files as H3.
- **Problem:** the upload URL stays valid for 300 s after `complete()` marks the file READY, and the
  length is not signed.
- **Effect:** upload a valid 1 KB PDF, get it verified, then PUT anything of any size to the same URL.
  Members download the unverified object.
- **Fix:** sign `ContentLength`; after verification copy the object to a key the client never had a URL
  for and serve only that key.

### H5. A removed participant keeps the meeting chat — Confirmed (found by two reviewers)
- **Where:** `apps/api/src/modules/meetings/meetings.service.ts:684-695` (`removeParticipant`), `:499-504`.
- **Problem:** removal writes a ban and takes the user out of the meeting room. It does not set
  `removedAt` on the meeting conversation member or remove the socket from the conversation room.
- **Effect:** the removed student still receives every chat message and can keep posting.
- **Fix:** in `removeParticipant`, set `removedAt` for that member and call
  `realtime.removeUserFrom(targetId, Rooms.conversation(chatId))`.

### H6. A roster import can demote an admin, including the only one — Confirmed · since design 09
- **Where:** `apps/api/src/modules/admin/roster.service.ts` (`checkRow`, `applyRow`).
- **Problem:** the new guard only blocks student ↔ staff. A `faculty` or `head` row for an existing ADMIN
  is inside the staff category, so the role is overwritten unless `roleOverridden` is true. That flag
  is false for the bootstrap admin and for admins created with "Add staff".
- **Effect:** an admin who lists themselves in a faculty CSV becomes FACULTY. Undo is admin-only, so a
  sole admin is locked out.
- **Fix:** the roster must never change the role of an existing staff account (mark the row
  `roleKept`); at minimum never touch ADMIN. Staff rows should only set classes / head-of.

### H7. A head who teaches in another course gets head powers there — Confirmed
- **Where:** `apps/api/src/modules/org/org-query.service.ts:155-165`; used by attendance, appeals,
  reports and meeting attendance.
- **Problem:** `manageableSectionIds(userId, 'HEAD')` is "sections I teach + sections under my courses",
  and every "is head of this section" check uses it.
- **Effect:** the CSE head who teaches one subject in an ECE section can edit, finalize and export
  other teachers' sessions for that section and decide its appeals.
- **Fix:** add `isHeadOfSection()` built only from headed courses and use it for head authority.

### H8. Chat goes dead after signing out and in again in the same tab — Confirmed (two reviewers)
- **Where:** `apps/web/src/app/auth.tsx:45-51`; `lib/socket.ts:33-36`; `features/chat/chatEngine.ts:69-71`.
- **Problem:** sign-out discards the socket, but nothing calls `chatEngine.stop()`. On the next sign-in
  `start(sameUserId)` returns early, so all listeners stay on the dead socket.
- **Effect:** no new messages, receipts or typing until a hard reload; a permanent "Offline" banner.
  With a different user in the same tab, stale read markers remain.
- **Fix:** call `chatEngine.stop()` in `reset()`, clear `lastRead`/`blocked` in `stop()`, and key
  `start()` on the socket instance as well as the user.

### H9. Production secrets are not git-ignored — Proven
- **Where:** `.gitignore:7-9`; `infra/prod.env.example:1`.
- **Problem:** the patterns are `.env` and `.env.*`. `git check-ignore infra/prod.env infra/certs/privkey.pem`
  matches neither, although the example file says `prod.env` is ignored.
- **Effect:** `git add -A` on the server commits every production secret and the TLS key.
- **Fix:** add `infra/prod.env`, `infra/certs/`, `*.pem` to `.gitignore`; use `**/.env` and `**/.env.*`
  in `.dockerignore`.

---

## Medium

### API — identity and admin
| # | Status | Where | Problem | Fix |
|---|---|---|---|---|
| M1 | Confirmed | `users-admin.service.ts:76-89` | Users list loses the search on page 2: both spreads write the key `OR`, so the cursor replaces the search. | Build `search` and `after` separately and combine with `AND`. Validate the decoded cursor with zod. |
| M2 | Confirmed | `users-admin.service.ts` (`block`, `unblock`) | Block then unblock turns a PENDING sign-up into ACTIVE with no section and no approval. | Refuse to block PENDING, or restore the previous status. |
| M3 | Confirmed | `users-admin.service.ts` (`update`) + web dialog text | A role change kills access tokens but not sessions; the next refresh works. The dialog says "signed out". Live sockets keep the old role. | Call `sessions.revokeAllForUser` on role change. |
| M4 | Confirmed | `users-admin.service.ts` (`update`), `AdminUserDetailPage.tsx` | Changing a head's course adds a second course instead of replacing it. | Delete other HEAD memberships when `courseId` is given, or list all in the UI. |
| M5 | Traced | `session.service.ts:114-146`, `realtime.gateway.ts` | Partial revocation ("sign out other sessions") misses tokens from an already-rotated session id and never disconnects sockets. With two tabs it can sign out the tab that made the change (also applies to the new set-password step). | Revoke by session family; put each socket in a `session:<sid>` room and disconnect on revoke. |
| M6 | Traced | `auth.service.ts` (`signupStart`), `otp.service.ts` | Anyone can restart a classmate's sign-up with their own password; the victim then enters the new code and creates the account with the attacker's password. | Return a flow token from `signup/start` and require it on verify, or take the password at verify. |
| M7 | Traced | `roster.service.ts` (`apply`, `undoImport`) | Import is not crash-safe: undo data is saved only at the end, so a killed worker leaves `COMMITTING` forever. Undo restores roster rows unconditionally and never syncs sockets. | Persist undo data per chunk in the same transaction; resume from a progress cursor; sync sockets after undo. |
| M8 | Confirmed | `packages/shared/src/policy.ts:37-38`, `email.ts` | Admin-set email patterns are not compiled or bounded. An invalid regex makes sign-up, reset and approvals return 500; a nested quantifier is a ReDoS on public endpoints. | `superRefine`: compile in try/catch, require anchors and a capture group, reject nested quantifiers. |
| M9 | Confirmed | `realtime.gateway.ts:46-71` | `handleConnection`/`handleDisconnect` await the database and Redis with no try/catch, and there is no `unhandledRejection` handler. A blip during a reconnect storm can end the process. | Wrap both; disconnect the client on failure. |
| M10 | Traced | `roster.service.ts:227`, `auth.service.ts` (`signupVerify`) | Two CSV rows with the same enrollment ID both import; the second student's sign-up then fails with 409 after the code is used. | Track IDs within the file; on clash at sign-up create the user without the ID and flag it. |

### API — attendance and reports
| # | Status | Where | Problem | Fix |
|---|---|---|---|---|
| M11 | Confirmed | `attendance.service.ts:155-197` | The FINAL lock is checked outside the transaction, so an edit racing a finalize changes a locked session. | `SELECT … FOR UPDATE` the session inside the transaction and re-check. |
| M12 | Confirmed | `attendance.service.ts:321-325` | `?sectionId=` replaces the head's scope filter (same object key), exposing other sections' session lists. | Combine with `AND`. |
| M13 | Traced (two reviewers) | `roll-call.service.ts:100-179`, `TakeAttendancePage.tsx:80-90` | Saving a roll call is not idempotent: a retry after a lost response creates a second class, and absentees are counted and notified twice. | Client request id with a unique column; return the existing session on conflict. |
| M14 | Traced | `my-attendance.service.ts`, `dashboards.service.ts` | The student's headline percentage is computed from the newest 400 records only, so it drifts from the per-subject table late in a semester. | Take totals from the uncapped SQL tallies. |
| M15 | Traced | `meeting-attendance.service.ts:462-484` | A recompute can overwrite a teacher's edit made while it runs. | `updateMany … where decidedBy = 'SYSTEM'`, or lock the session row. |
| M16 | Traced | `meeting-attendance.service.ts:379-413` | If recompute fails, records stay NOT_MARKED and finalize accepts them; the CSV exports them as absent. | Re-run recompute in the retry; refuse to finalize NOT_MARKED rows. |
| M17 | Traced | `attendance.service.ts:36-44, 278-322` | Admin attendance queries are not scoped by `orgId` (no effect with one organisation). | Add `section: { orgId }`. |

### API — chat, canvas, ops
| # | Status | Where | Problem | Fix |
|---|---|---|---|---|
| M18 | Confirmed | `org-admin.service.ts:270-281`, `roster.service.ts` (undo) | An unassigned teacher's open sockets keep receiving section-chat messages (the conversation id is discarded, no `leaveConv`). | Pass `leaveConv` to `syncSockets`. |
| M19 | Confirmed | `realtime/presence.service.ts`, `chat.gateway.ts:67` | "Online" expires after 120 s for a connected user who is not typing. | Refresh the TTL from a server heartbeat. |
| M20 | Confirmed | `chat/conversations.service.ts:230-242` | Adding existing members resets their role to MEMBER (can demote the owner) and double-counts toward the 256 limit. | Only create new members and revive removed ones. |
| M21 | Confirmed | `canvas/canvas.logic.ts:66-72`, `canvas.service.ts:781-884` | A text label cut at 39 UTF-16 units can split an emoji; Postgres rejects that JSON, so the flush fails every time and finalize (which calls it uncaught) never snapshots or frees the board. The Postgres rejection itself was not run here. | Truncate by code point; strip `\u0000` and lone surrogates in `sanitizeElement`; catch flush errors in `finalize`. |
| M22 | Confirmed | `packages/shared/src/schemas/canvas.ts:5-13`, `compose.prod.yml` | No byte budget per board: 5,000 × 64 KB ≈ 320 MB in Redis, no TTL, Redis capped at 1 GB with `noeviction`. A few boards stop every Redis write. | Track bytes per board in the Lua script; add a TTL; separate the queue's Redis. |
| M23 | Traced | `canvas.service.ts:296-308` | Rejected canvas updates are logged without limit (thousands of rows per second from one blocked client). | Cap logged rejections per user. |
| M24 | Traced | `canvas.service.ts:74-101, 859-884` | End-of-meeting races: finalize can drop the board mid-flush, and a join during end reloads a board that is never dropped. | Take the flush lock in finalize; re-check meeting status after load. |
| M25 | Traced | `compose.prod.yml`, `ops/backup.service.ts` | Backups sit on the same disk and credentials as the data; the app connects to Postgres as superuser. | Separate backup endpoint and keys; a non-superuser app role. |

### Web
| # | Status | Where | Problem | Fix |
|---|---|---|---|---|
| M26 | Confirmed | `chat/chatEngine.ts:214-235` | A message sent while another awaits its ack is never flushed; it shows "sending…" until the next send. Any timeout or rate-limit error also stalls the queue with no retry. | Loop on live state and retry transient errors with backoff. |
| M27 | Confirmed (client) | `chat/chatEngine.ts:180-197` | After a long disconnect the server returns at most 200 messages per chat; the client ignores the truncation, leaving a silent hole. | Page until done, or reset and reload the thread. |
| M28 | Confirmed | `reports/ReportsPage.tsx:25-44` | "Show more" on the below-limit list re-appends page 0 (placeholder data), giving duplicates and hiding the last students. The placeholder setting was not re-read. | Use `useInfiniteQuery`. |
| M29 | Traced | `faculty/TakeAttendancePage.tsx:228-258` | Marks are seeded once; a roster refetch with a new student makes `marks.get(id)!` undefined and the page crashes, losing the roll call. | Default missing ids to present; stop refetch while marking. |
| M30 | Confirmed | `faculty/ReviewAttendancePage.tsx:80-88` | Finalize does not invalidate attendance queries, so "Review" reopens the session just finalized. | Invalidate `['att']` and the dashboard. |
| M31 | Confirmed | `app/auth.tsx` (`logout`) | A failed logout request still shows the sign-in screen while the cookie stays valid; a reload signs the previous user back in. | Retry, and show a blocking error instead of the anonymous state. |
| M32 | Confirmed | `lib/api.ts:44-62` | Any non-OK refresh (502 during a deploy, offline) is treated as session expiry: every tab is thrown to sign-in and loses its work. | Treat only 401 as expiry. |
| M33 | Confirmed | `lib/push.ts`, `app/auth.tsx` | The push subscription is never removed on sign-out, so a shared computer keeps showing that user's notifications. | Delete the subscription and call `unsubscribe()` in `logout`. |
| M34 | Confirmed | `public/sw.js:20-33` | Clicking a notification navigates the first open tab, which can be a live meeting. | Post a message to the app and skip meeting tabs. |
| M35 | Confirmed | `meetings/useLiveRoom.ts:76-79` | Audio is attached only if the container already exists; tracks that arrive during connect are skipped, so a late joiner may not hear the teacher. Needs a live test. | Create the audio container in the hook, or attach existing tracks after connect. |
| M36 | Traced | `meetings/MeetingRoomPage.tsx:1519-1613` | A dropped video connection (other than removed/ended) leaves the normal room on screen with no message or rejoin button. | Add a "disconnected" state with Rejoin. |
| M37 | Traced | `canvas/CanvasBoard.tsx:150-222` | The echo guard advances for remote elements that were not applied, so local edits are never sent; a reconnect replaces the scene and wipes unsent drawings. | Advance only for applied elements; merge on re-join. |

---

## Low

**API**
- L1 (Confirmed) `attendance.controller.ts:92` — bulk export has no `ExportLimitGuard`.
- L2 (Confirmed) `attendance.service.ts:327` and `platform-admin.service.ts:108` — a malformed cursor returns 500; validate and return 400.
- L3 (Traced) `appeals.service.ts:208-301` — the appeals list runs roughly four queries per appeal.
- L4 (Traced) `reports.service.ts:630-680` — "warn" uses the policy limit to pick students but the custom limit in the message; the dedupe key is set before the notification succeeds.
- L5 (Traced) `appeals.service.ts:328-336` — accepting an appeal does not re-check that the record is still absent/review.
- L6 (Traced) `announcements.service.ts:187` — clearing or shortening an expiry is validated against the old value.
- L7 (Traced) `notifications.service.ts:94-96` — notifications fire before the surrounding transaction commits.
- L8 (Traced) `chat.gateway.ts:20-21`, `messages.service.ts:202-216` — typing caches never shrink; `chat:sync` is unthrottled.
- L9 (Traced) `platform-admin.service.ts:132`, `roster.service.ts:252` — two CSV exports skip the formula-escaping helper.
- L10 (Traced) `auth.service.ts` (`resetStart`) — the 60 s cooldown reveals whether an account exists.
- L11 (Traced) `org-admin.service.ts` — archived unit names stay reserved; concurrent moves can create a cycle.
- L12 (Confirmed) `livekit.service.ts:57-66` — the host token carries `roomAdmin` it does not need.
- L13 (Confirmed) `infra/scripts/restore-from-backup.sh:57` — `pg_restore --clean` without `--single-transaction`.
- L14 (Traced) `nginx/templates/nextwave.conf.template:63-65` — the webhook block is exact-match only (signature check still protects it).
- L15 (Traced) `compose.prod.yml` — no memory limits or healthchecks on worker, storage, video, nginx; `/health/ready` is public and unthrottled.

**Web**
- L16 (Confirmed) `components/overlay.tsx`, `admin/StaffDialogs.tsx` — the one-time temporary password dialog closes on Esc or an outside click · since design 09.
- L17 (Traced) `chat/ChatPage.tsx:629-647` — an attachment sends with the text captured at pick time and clears newer text.
- L18 (Traced) Settings toggles send the whole preference object, so two quick toggles overwrite each other; push can only be enabled during onboarding.
- L19 (Traced) `AnnouncementStatsPage`, `SectionReportPage` — state or placeholder data from the previous item shows as current ("Reminder sent ✓", wrong count in the warn dialog).
- L20 (Traced) Several mutations and downloads have no error handler (audit and roster exports, unblock, quiet hours, "Delete for me"); `WeeklyChart` clips any week below 50% to 50%.

---

## Checked and found sound
- Deny-by-default global guard; temporary-password sessions limited to three routes, sockets refused.
- Refresh-token rotation with reuse detection; login timing equalised; lockout keys hashed.
- Chat message sequence numbers and idempotency; membership checked on every chat path.
- All raw SQL is parameterised; CSV exports escape formulas except the two in L9.
- Meeting join rules, host-only actions, participant token grants, webhook signature check.
- Canvas permission rules match between client and server; the Lua apply script is atomic.
- Backup commands use argument arrays (no shell); `/metrics` is not reachable through nginx.
- No `dangerouslySetInnerHTML`; links limited to http/https; access token kept in memory only.
- Attendance percentage maths, IST date handling and division-by-zero guards.

## Suggested order
1. **Before any real use:** H9 (secrets), H1 (reject is broken), H2 (OTP), H3 + H4 (uploads), H6 (admin demotion).
2. **Access and privacy:** H5, H7, M2, M3, M12, M18, M31, M33.
3. **Data correctness:** M11, M13, M14, M15, M16, M21, M29.
4. **Reliability in class:** H8, M26, M27, M35, M36, M37, M9, M22.
5. **The rest**, grouped by file to keep changes small.

Each fix should come with a test that fails first. H1 and H9 already have a reproduction above.

## Limits of this review
- Only H1 and H9 were executed. Everything else is from reading code.
- Items marked "Traced" were not independently re-read line by line.
- Browser behaviour (M35, M36, M37) needs a test with two real participants.
- No dependency audit (`npm audit`) and no load test were run as part of this review.
