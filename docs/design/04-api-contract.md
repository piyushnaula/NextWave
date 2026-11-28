# NextWave — API Contract

Base URL `/api/v1`. JSON. Auth: `Authorization: Bearer <access JWT>` except where marked **public**. Bodies validated with Zod schemas from `packages/shared` (same schema on the client).

**Error format** (every non-2xx):
```json
{ "error": { "code": "VALIDATION", "message": "Mark every student in the section (2 not marked).", "details": { "duplicates": [], "strangers": [], "missing": ["<studentId>", "<studentId>"] } } }
```
Status codes: 400 validation, 401 no/expired token, 403 role/scope, 404 not found *or not visible* (no existence leak), 409 state conflict (finalized, duplicate), 422 business rule, 429 rate limit (with `Retry-After`).

**Pagination:** cursor based — `?cursor=<opaque>&limit=20` → `{ items, nextCursor }`.

## Auth & me
| Method | Path | Notes |
|---|---|---|
| POST | `/auth/signup/start` **public** | {name, email, password} → domain + pattern check, emails OTP (always 202) |
| POST | `/auth/signup/verify` **public** | {email, code} → creates user; roster match → ACTIVE (role/section from roster) else PENDING; returns {rosterMatch, role, sectionLabel} |
| POST | `/auth/password-reset/start` **public** | {email, newPassword} → 202 regardless of existence |
| POST | `/auth/password-reset/verify` **public** | {email, code} → set password, revoke all sessions |
| POST | `/auth/otp/resend` **public** | {email, purpose}; 60 s cooldown |
| POST | `/auth/login` **public** | {email, password, remember} (M11: `deviceKey` removed) → {accessToken, user, accountState}; sets refresh cookie; lockout 5/15 min |
| POST | `/auth/refresh` **public (cookie)** | rotate refresh; reuse → revoke family |
| POST | `/auth/logout` | revoke current session |
| POST | `/auth/logout-all` | revoke all sessions |
| POST | `/auth/password/change/start`, `/auth/password/change/verify` | OTP-gated change |
| GET | `/me` | profile, roster line, role, capabilities, accountState (`ONBOARDING\|PENDING\|ID_MISMATCH\|ACTIVE`) |
| POST | `/me/roster-dispute` · `/me/onboarding/complete` | onboarding steps (M11: 2 steps; `/me/devices*` and `/me/device-reset-request` removed) |
| GET/DELETE | `/me/sessions`, `/me/sessions/:id` | signed-in sessions list / revoke one |
| GET/PUT | `/me/settings` | notification prefs, quiet hours, faculty defaults |
| POST/DELETE | `/me/push-subscriptions` | Web Push |
| GET | `/me/badges` | nav counts: unread chat, announcements to act, review, appeals, pending approvals, open reports |
| GET | `/me/dashboard?period=week\|month\|semester` | student home: period stats (+ trend vs last month), subjects (semester), today's timetable (status `JOIN` (live meeting) / `LATER` / `DONE` + the student's `mark` once attendance was taken — M11), recent decisions, unread + must-acknowledge + open appeals |
| GET | `/faculty/dashboard` | faculty/head home (M11): stats `sessionsThisWeek`, `rollCallThisWeek`, `csvThisWeek`, `meetingThisWeek`, review counts, open appeals + oldest age, below-limit in my own (section, subject) pairs; today's slots with prefill links and `takenSessionId` (attendance already taken today); info-only insight (appeals > 1 day); recent sessions |

## Org & admin
| Method | Path | Notes |
|---|---|---|
| GET | `/units/mine` | my units + ancestors (for audience path chips) |
| GET | `/units/postable` | tree with `canPost` + lock reason (Compose) |
| GET | `/users/search?q=` | directory (name / enrollment id; ACTIVE only) |
| GET/POST/PATCH/DELETE | `/admin/units`, `/admin/units/:id` | tree CRUD, move, archive (SECTION create → section chat) |
| GET/POST/DELETE | `/admin/units/:id/teachers` | teaching assignments (teacher, subject); 422 unless the section's course is one of the teacher's branches and the subject is in their can-teach list |
| GET | `/admin/users/:id/teaching` | faculty/head only (422 otherwise): branches, can-teach subjects, classes (section label × subject), options (courses → years → sections, all subjects) |
| PUT | `/admin/users/:id/teaching` {courseIds, subjectIds} | replaces both lists; 409 if a removed branch/subject is still used by a class ("remove those classes first"); audited `teaching.profile` |
| POST | `/admin/users/:id/teaching/assignments` {subjectId, sectionIds[1..30]} | one subject in several sections (already-taught ones skipped); each audited `teaching.assign`; teacher joins section + chat as moderator |
| DELETE | `/admin/users/:id/teaching/assignments/:assignmentId` | removes one class (section membership and chat removed if it was their last class there); audited |
| GET | `/admin/faculty` | active faculty/heads with `courseIds` and `subjectIds` (section card filters by them) |
| GET/POST/PATCH | `/admin/subjects` | catalogue |
| GET/POST/PATCH/DELETE | `/admin/timetable` | slots |
| POST | `/admin/roster/validate` | multipart CSV → importId + totals + problem rows |
| POST | `/admin/roster/:importId/commit` | job; progress via socket `roster:progress` |
| POST | `/admin/roster/:importId/undo` · GET `/admin/roster/imports` · GET `/admin/roster/:importId/skipped.csv` | |
| GET | `/admin/approvals` · POST `/admin/approvals/:userId` {decision, sectionId} | pending queue; approves **students only** (design 09) |
| POST | `/admin/staff` {name, role: FACULTY\|HEAD\|ADMIN, email?, courseId?} | creates a staff account; returns `{id, email, temporaryPassword, expiresAt}` once (`no-store`); audited `user.staff.create` |
| POST | `/admin/users/:id/temp-password` | staff only: new temporary password, signs out everywhere; audited `user.temp_password` |
| POST | `/auth/password/initial` {currentPassword, newPassword} | temporary → permanent password; returns a fresh `{accessToken, user}`. Until then every other route answers 403 `PASSWORD_CHANGE_REQUIRED` |
| GET | `/admin/stats` | console tiles: users, students, pending, mismatches, sections, courses, `liveMeetings` ("Live now", M11), online |
| GET | `/admin/users?q=&role=&status=` · GET `/admin/users/:id` | list + detail (sessions, attendance summary, audit; devices removed in M11) |
| PATCH | `/admin/users/:id` | role (inside staff only; student ↔ staff is 422 `ROLE_CATEGORY_LOCKED`) / section — audited |
| POST | `/admin/users/:id/logout-all` | (M11: admin device routes and `/admin/devices/shared` removed) |
| GET/POST | `/admin/flags`, `/admin/flags/:id/resolve` | ID mismatch, disputes |
| GET/PUT | `/admin/policies` · POST `/admin/policies/test-email` | versioned |
| GET/PUT | `/admin/feature-flags` | |
| GET | `/admin/audit?action=&actor=&entity=&from=&to=` · GET `/admin/audit/export.csv` | |
| POST | `/admin/attendance/sessions/:id/unlock` {reason} | FINAL → UNLOCKED |
| GET | `/admin/moderation/reports?status=` · POST `/admin/moderation/reports/:id` {action: REMOVE\|MUTE\|DISMISS, duration?} · GET `/admin/moderation/mutes` · DELETE `/admin/moderation/mutes/:id` | teachers see reports from their sections |
| GET | `/admin/system` | admin: KPIs (online sockets, p95 chat/canvas over 15 min vs 300/150 ms — attendance-submit KPI removed in M11, class-hours uptime this IST month vs 99.5 %), service tiles (API copies from heartbeats, Postgres, Redis, storage, LiveKit, worker, push delivery), `videoDegraded`, jobs (waiting / done·1 h / failed per job, retry-or-see), backups (last ok, last restore test, running, recent), `grafanaUrl`. Every probe has a timeout; a down dependency only turns its tile red |
| GET | `/admin/system/jobs/:queue/failed?name=` | failure reasons only (≤ 300 chars, never job data), 50 newest |
| POST | `/admin/system/jobs/:queue/retry-failed` {name} | only jobs marked safe to repeat (422 otherwise); audited `system.jobs.retry` |
| POST | `/admin/system/backups/run` · `/admin/system/backups/restore-test` | 202, queued for the worker; 409 while one is running |
| GET | `/metrics` (no prefix) | Prometheus; internal network only (nginx 404); optional `METRICS_TOKEN` bearer |

## Chat & media
| Method | Path | Notes |
|---|---|---|
| GET | `/conversations?type=all\|direct\|groups\|sections&q=` | my chats: unread, last preview, DM peer (online, readMyLast), mutedUntil |
| POST | `/conversations` | {type: DIRECT, userId} (returns existing; race-safe) or {type: GROUP, title, memberIds} · 60 DMs / 10 groups per hour |
| GET | `/conversations/:id` · `/conversations/:id/messages?afterSeq=&beforeSeq=&q=&limit=` | member only (404 otherwise); hidden + blocked filtered; removed → tombstone |
| POST | `/conversations/:id/messages` {clientMsgId, body?, mediaId?, replyToId?} | REST fallback of `chat:send` (idempotent) |
| POST | `/conversations/:id/read` {seq} | cursor clamp; clears the collapsed inbox row |
| POST | `/conversations/:id/members` · POST `/conversations/:id/leave` | groups only (owner/mod adds) |
| POST | `/conversations/:id/mute` {duration: 1h\|8h\|1w\|forever\|off} | my notification mute |
| POST | `/conversations/:id/moderation/mute` {userId, duration: 1h\|1d\|7d, reason} · `/moderation/unmute` {userId} · `/moderation/remove` {userId} | mods/owners/admin; system line + audit; remove = groups only |
| DELETE | `/messages/:id` · GET `/messages/:id/info` | delete for me; read-by list (sender or mod) |
| POST | `/messages/:id/report` {reason, details?, hideSender} | member, not own message; 20/h; reporter never exposed |
| GET | `/users/search?q=` · GET `/users/blocked` · POST/DELETE `/users/:id/block` | same-org active people; hide a person |
| GET | `/moderation/stats` · `/moderation/reports` · `/moderation/muted` · `/moderation/handled` · POST `/moderation/messages/:id/actions` {action: remove\|mute(+duration)\|kick\|dismiss} | admin: whole org; teachers/owners: chats they moderate |
| POST | `/attendance/sessions/:id/share` | posts the session summary into the section chat (one post per session) |
| POST | `/media/upload-url` {fileName, mimeType, size, purpose} | allow-list + size policy → presigned PUT + mediaId |
| POST | `/media/:id/complete` · GET `/media/:id/url` | owner only; verifies real size + magic bytes inline (HEAD + 16-byte ranged GET) → READY or BLOCKED (object deleted); 5-min signed GET, access rule per purpose (announcement: anyone who can see a notice it is attached to) |

## Announcements & notifications
| Method | Path | Notes |
|---|---|---|
| GET | `/announcements/scope` | staff: poster tree with `canPost`, `selectAll` (faculty year rows), lock notes, student counts |
| POST | `/announcements/reach` {targetUnitIds[]} | staff: distinct recipients for a target set (same rule as the snapshot); targets scope-checked |
| POST | `/announcements` | {title, body, priority, requiresAck, targetUnitIds[], attachmentIds[], dueAt?, expiresAt?, senderLabel? (head/admin)} — 403 `TARGET_NOT_ALLOWED` {unitIds} for any target outside scope; attachments must be the poster's READY uploads; snapshot of recipients written in the same transaction; 20 posts/h |
| GET | `/announcements/feed?filter=all\|important\|ack\|expired&q=&cursor=&limit=` | fan-out on read (targets ∩ my units and ancestors) |
| GET | `/announcements/summary` | audience path, needs-action (unacked / upcoming due), by-sender counts |
| GET | `/announcements/:id` · PATCH `/announcements/:id` (author/admin, audited before/after; audience and requiresAck are immutable) | |
| POST | `/announcements/read` {ids[≤50]} · POST `/announcements/:id/read` · POST `/announcements/:id/ack` | idempotent; ack implies read; 400 `ACK_NOT_REQUIRED` |
| GET | `/announcements/mine` · GET `/announcements/:id/stats` · GET `/announcements/:id/non-ack.csv` · POST `/announcements/:id/remind` | author or same-org admin, else 404; counts over the recipient snapshot; remind once per 6 h (atomic claim, 429 `REMIND_COOLDOWN`) |
| GET | `/notifications?cursor=&category=attendance\|announcements\|meetings\|chat` · POST `/notifications/read-all` {category?} · POST `/notifications/:id/read` | own inbox only (other ids → 404); rows carry `kind`, `badge`, `highlight` |
| POST | `/me/push-subscriptions` | endpoint must be https on a known push service host (FCM, Mozilla, WNS, Apple) — SSRF guard, re-checked in the worker |

## Attendance
M11: GPS endpoints removed — `POST /attendance/sessions` (start GEO), `…/code`, `…/extend`, `…/close`, `/attendance/room-presets*`, student `/attendance/open`, `/attendance/sessions/:id/student`, `/attendance/sessions/:id/submit`. Roll call and CSV import below; review / finalize / unlock / export / share / appeals are shared with meeting attendance.

| Method | Path | Notes |
|---|---|---|
| GET | `/attendance/teaching` | my sections × subjects (+ roster size, today's slot prefill) |
| GET | `/attendance/roll-calls/roster?sectionId&subjectId` | faculty/head assigned to that section + subject (a head only if they teach it; else 404): active roster (id, name, enrollmentId) + roll calls already taken today (UI warns before a second one) — M11 |
| POST | `/attendance/roll-calls` | M11. {sectionId, subjectId, classAt? (default now), source `ROLL_CALL\|CSV_IMPORT`, fileName? (CSV), marks[{studentId, status `PRESENT\|ABSENT\|EXCUSED`, note? (required for EXCUSED)}] (1–1,000), finalize? (default false)} → {id, status `REVIEW\|FINAL`, counts}. Assigned teacher only (404 otherwise); 422 if marks don't cover every active roster student exactly once (`details` {duplicates, strangers, missing}), classAt in the future (> 5 min skew) or > 14 days back. Records `decided_by TEACHER`, reason `ROLL_CALL`/`CSV_IMPORT`; audit `attendance.roll_call` / `attendance.csv_import`; one notice per absent student (kind `attendance_absent`, pref `attendanceOpen`) |
| POST | `/attendance/csv-import/preview` | M11. multipart `file` (.csv, ≤ 2 MB) + sectionId + subjectId; header must have `enrollment_id`, `status` (`note` optional), ≤ 1,000 rows; status `P/A/E` or full words, any case → {fileName, rows, marks[], problems[{row, value, problem}] (missing ID, bad status, not in this section, listed twice), missing[] (roster students not in the file)}. Nothing is saved; confirming sends the marks to `POST /attendance/roll-calls` with `source: CSV_IMPORT` |
| GET | `/attendance/csv-import/template.csv?sectionId&subjectId` | M11. roster pre-filled `enrollment_id,name,status,note` with everyone `P`; counts toward the CSV export limit |
| GET | `/attendance/sessions?status=&sectionId=&q=&cursor=&limit=` | teacher list (head: course) |
| GET | `/attendance/sessions/:id` | teacher review view: counts, records, audit |
| POST | `/attendance/sessions/:id/finalize` · `/attendance/sessions/finalize-bulk` | REVIEW/UNLOCKED → FINAL |
| PATCH | `/attendance/sessions/:id/records/:studentId` | {status, note (required)} — 409 if FINAL |
| POST | `/attendance/sessions/:id/records` | add by hand {studentId, status, note} |
| GET | `/attendance/sessions/:id/export.csv` · POST `/attendance/sessions/export` {ids[]} (zip) | ERP profile |
| GET | `/attendance/me` · `/attendance/me/export.csv` | student, own data only, current semester: summary (REVIEW counts as absent, EXCUSED left out), subjects with teacher + classes needed / can miss, records with plain reasons and appeal state (`CAN` / `OPEN` / `ACCEPTED` / `REJECTED`), my appeals |
| POST | `/attendance/appeals` {sessionId, reasonCode `MARKED_WRONG\|LATE\|MEDICAL\|NETWORK\|OTHER` (M11), details 5–500} | student: own REVIEW/ABSENT record (FINAL included) within the appeal window (14 days); one appeal per class (409); others' sessions 404; teacher notified |
| GET | `/attendance/appeals?view=open\|decided` | session teacher (head: + every session of the course): cards with the server-built evidence lines |
| POST | `/attendance/appeals/:id/decide` {decision `ACCEPT\|REJECT`, reply 3–500} | first decision wins (409 after); accept → record PRESENT, decided_by APPEAL (also on FINAL); audited; student notified with the reply |
| GET | `/reports/assignments` | faculty/head: my teaching assignments ("2023 · B · DBMS") |
| GET | `/reports/sections/:sectionId?subjectId=` · `/export.csv` | register: teacher of that pair, head of the course, or admin (404 otherwise); closed sessions this semester, last 12 cells, lowest first |
| GET | `/reports/course?yearId=&sectionId=&subjectId=&limit=60..90 (step 5)&offset=` · `/course/export.csv` | role scope (faculty: own pairs; head: course; admin: org) narrowed by filters (out of scope → 404); FINAL sessions only; stats, weekly series (8 IST weeks), sections table, below list (overall OR any subject) 20 per page |
| POST | `/reports/warn` {sectionId?, subjectId?, yearId?, limit?} | faculty: one own (section, subject); head/admin: course filters. Below list recomputed on the server; one warning per student per scope per day (Redis); audited |

## Meetings & canvas
| Method | Path | Notes |
|---|---|---|
| GET | `/meetings` | {live, upcoming, ended} I can see: hosted, invited, ORG, my section (SECTION), my course (COURSE); live count vs roster, my minutes in (ended) |
| GET | `/meetings/options` | staff: sections I teach (+ subjects), headed courses, canOrg, faculty defaults |
| POST | `/meetings` | {title, access, unitId?, subjectId?, inviteeIds[], startsAt? (omit = start now), durationMin 55\|90\|120, canvasMode, camerasOffAtJoin, postPackToChat} — faculty: taught sections + invite; head: + headed course + org; admin: any · creates the MEETING chat · reminder job |
| GET | `/meetings/:id` · DELETE `/meetings/:id` | detail (access-checked) · cancel (host, before it starts) |
| POST | `/meetings/:id/join-token` | `decideJoin` → 15-min LiveKit token (identity = user id, name from roster, no self-rename; students: camera + mic unless locked, no screen share/data; host: roomAdmin). Host's first join starts the meeting and notifies the class. 409 `MEETING_NOT_STARTED` / `MEETING_ENDED`, 403 `SECTION_RESTRICTED` {title} / `NOT_INVITED` / `REMOVED_FROM_MEETING`, 404 other org |
| POST/DELETE | `/meetings/:id/reminder` · GET `/meetings/:id/calendar.ics` | "Remind me" (push 10 min before) · calendar file |
| GET | `/meetings/:id/people` | host/admin: joined people, roster vs guest, first join, reconnected, hand, mic allowed |
| POST | `/meetings/:id/participants/:userId/mute` · `/allow-mic` · `/remove` · POST `/meetings/:id/mics` {lock} · POST `/meetings/:id/end` | host (or admin), audited; remove = ban; mics lock = "Mute all" until allowed; end is idempotent |
| POST | `/webhooks/livekit` | signed (JWT + sha256 of the raw body), deduped by event id → JOIN/LEAVE presence; join enforces bans / ended / mic lock; `room_finished` ends the meeting only after its planned end |
| POST | `/webhooks/livekit` **public (signed)** | JOIN/LEAVE |
| POST | `/meetings/:id/attendance` {presenceCheck, answerS 30\|60\|90, leftEarlyPct 50–95, shortStayMin 5–120, showGuests} | host of a LIVE single-section class (SECTION access + subject; else 422 `ATTENDANCE_NOT_AVAILABLE`); 10/min. Snapshot from LiveKit (identity = user id; webhook log if LiveKit is unreachable) + reconnect grace → one MEETING session per meeting (born REVIEW) + a `presence_checks` run; prompts the in-call roster; deadline job decides. 409 `CHECK_RUNNING` / `SESSION_FINAL` / `MEETING_NOT_STARTED`. → `PresenceCheckState` |
| POST | `/meetings/:id/attendance/checks/:checkId/stop` | host: "Stop early" — closes the window now and decides |
| GET | `/meetings/:id/attendance` | host (edit), head of the course (edit), admin (read); 404 otherwise. Lazy-decides an overdue run. Rows with timeline segments, minutes, “I’m here” latency, status · reason; guests shown, never stored or counted; rules actually used; setup defaults |
| — | record edits / finalize / CSV | the shared session endpoints: `PATCH /attendance/sessions/:id/records/:studentId` {status, note}, `POST /attendance/sessions/:id/finalize` (409 `CHECK_RUNNING` while a run is open), `GET /attendance/sessions/:id/export.csv` |
| GET | `/meetings/:id/recap` | ENDED only (409 before). Teachers (host / head / admin) and everyone who could join (removed people refused): canvas replay steps {seq, label, show[], hide[]} + elements in their last saved shape, the pack post status, teacher-only "Class at a glance". The pack is posted by the worker 10 s after the end (once per meeting) when the host asked for it; the "post a pack" checkbox is the teacher's `facultyDefaults.postRecapToChat` (`PUT /me/settings`) |
| GET | `/meetings/:id/canvas/activity?filter=all\|undone&beforeSeq=&limit=60` | host/admin only (404 otherwise): `{rows: [{seq, at, action, badge, text, actorId}], nextBeforeSeq}` newest first; erase bursts aggregated |
| GET | `/meetings/:id/canvas/erased` · `/canvas/stats` · `/canvas/people` · `/canvas/elements/:elementId` | host/admin only: erased groups `{key, elementIds[], what, meta, at}` (cleared items excluded) · `{changes, elements, erased, undone, blocked}` · who can draw `{userId, name, blocked}` · "Who made this?" `{type, version, owner, lastEditor, blockedTries}` |
| — | board state, export | state comes over `canvas:join`; PNG/SVG/PDF export is done in the browser from the live scene (no server export endpoint) |

## Socket.IO events (namespace `/`, auth = access JWT)
Rooms: `user:{id}`, `conv:{id}`, `section:{id}`, `att:{sessionId}` (teacher), `meeting:{id}`, `board:{id}`.

| Client → Server | Server → Client |
|---|---|
| `chat:send {clientMsgId, conversationId, body?, mediaId?, replyToId?}` | ack `{clientMsgId, id, seq, createdAt, duplicate}`; room gets `chat:new` |
| `chat:delivered {convId, seq}` · `chat:read {convId, seq}` | `chat:new {message}` · `chat:receipt {convId, userId, deliveredSeq, readSeq}` |
| `chat:sync {[convId]: lastSeq}` | `chat:missed {convId, messages[]}` |
| `chat:typing {convId}` | `chat:typing {convId, userId}` · `presence:update {userId, online}` |
| — | `announcement:new {summary}` · `notification:new {notification}` · `badges:update {…}` |
| `attendance:subscribe {sessionId}` (teacher, review page) | `attendance:update {sessionId, counts}` (M11: `attendance:open`, `attendance:code`, `attendance:closed` removed) |
| `meeting:join {meetingId}` (access-checked; joins `meeting:{id}` + its chat room; ack carries `presence` — a still-open prompt for me — and `hostOnCanvas`, true while the host has the board open) · `meeting:leave` · `meeting:hand {meetingId, up}` · `meeting:presence_ok {meetingId, checkId}` (meeting-room members in the snapshot, before the deadline + 1.5 s; idempotent; 10/min) | `meeting:hand {meetingId, userId, name, up}` · `meeting:state {meetingId, status?, micLocked?, people?}` · `meeting:ended {meetingId, reason}` · `meeting:presence_check {meetingId, checkId, startedAt, deadlineAt, serverNow}` (prompted students) · `meeting:presence_answer {meetingId, checkId, answered, name}` (host) · `meeting:presence_done {meetingId, checkId}` (host + prompted) · `canvas:mode` also reaches the meeting room · `canvas:host_open {meetingId, open, hostName}` when the host opens / leaves the board (announced once per change; students in the video view are asked to open the canvas) |
| `canvas:join {meetingId}` (meeting access check, LIVE only; joins `board:{id}`) · `canvas:leave {meetingId}` | ack = full state `{boardId, meetingId, title, hostId, hostName, mode, seq, elements[], blocked[], people{id: name}, lastClear}`; re-join after every reconnect |
| `canvas:update {meetingId, elements[≤200]}` (≤64 KB each, ≤512 KB total, 20/s) | ack `{accepted: [{id, version, seq}], reverts: [{element, reason, ownerId}], dropped}` (reasons `STALE` · `NO_PERMISSION` · `NO_DRAW_PERMISSION` · `BLOCKED` · `BAD_AUTHOR` · `TOO_LARGE`); others get `canvas:update {meetingId, seq, elements[], actorId, action?}`; the host gets `canvas:rejected {meetingId, actorId, rejections[]}` for rule breaks (not `STALE`) |
| `canvas:pointer {meetingId, x, y}` (30/s, volatile) | `canvas:pointer {meetingId, userId, name, x, y}` |
| host: `canvas:mode {meetingId, mode}` · `canvas:block` / `canvas:unblock {meetingId, userId}` · `canvas:clear` · `canvas:undo_clear` · `canvas:restore {meetingId, elementIds[≤500]}` | `canvas:mode {meetingId, mode, seq}` (board **and** meeting room) · `canvas:blocked {meetingId, userId, blocked, seq}` · `canvas:clear {meetingId, seq, count}` · `canvas:undo_clear {meetingId, seq, count}` · element changes as `canvas:update` with `action` `CLEAR` / `UNDO_CLEAR` / `RESTORE` · `meeting:ended` when the board closes |

Every socket payload is Zod-validated and permission-checked server-side; failures return an ack `{ok:false, error}`.

## Changes after the 27 Nov 2026 review
- `POST /auth/signup/start` and `/auth/password-reset/start` return `{ ok, flowId }`. `POST /auth/signup/verify` and `/auth/password-reset/verify` take `{ email, code, flowId }`; a code with another flow's id is refused (`OTP_INVALID`).
- `POST /attendance/roll-calls` accepts `requestId` (UUID). The same id from the same teacher returns the session already saved.
- `PATCH /admin/users/:id` with `courseId` replaces a head's course; a role change ends the person's sessions.
- `POST /admin/users/:id/block` is refused (422) for a pending sign-up.
- `POST /attendance/sessions/:id/finalize` returns 409 while any record is `NOT_MARKED`.
- Keyset `cursor` values that do not decode return 400.

