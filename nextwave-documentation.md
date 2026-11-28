# NextWave — complete project documentation

For viva and interview preparation. Everything here describes the code in this repository as of
27 Nov 2026. Where something is designed but not verified, or planned but not built, it says so.

**How to use this file**
- Sections 1–4: what the project is and how it is put together. Learn these first.
- Sections 5–15: one section per feature — what it does, how it is implemented, why it was done that way.
- Sections 16–19: security, testing, deployment, limits.
- Section 20: likely viva questions with short answers.
- Deeper detail lives in `docs/design/` (requirements, architecture, data model, API contract, 7 ADRs).

---

## 1. The project in one page

**What it is.** A campus communication and attendance platform for Graphic Era Hill University:
chat, targeted announcements, online classes with a shared whiteboard, and teacher-led attendance
with review, appeals and reports.

**Problem it addresses** (`docs/design/01-problem-and-requirements.md`)
- Notices are scattered over WhatsApp, email and notice boards; nobody knows who has read what.
- General meeting tools let outsiders in and their whiteboards have no accountability.
- Attendance marks have no record of who decided, why, or what changed later.

**Three ideas that make it more than "a chat app"**
1. **Accountable attendance.** Every mark records who decided it and why. Every later change needs a
   note and is written to an append-only audit log. Students see the reason and can appeal.
2. **Accountable collaboration.** Every whiteboard element has a server-verified owner. The server,
   not the browser, decides whether an edit is allowed, and reverts the ones that are not.
3. **Closed and structured.** Only university emails get in. Groups, announcement targets and
   permissions follow the university's own tree (University → Course → Year → Section).

**Who uses it**

| Role | What they do |
|---|---|
| Student | Chat, read and acknowledge notices, join classes, see own attendance, appeal a mark |
| Faculty | Take attendance, review and finalize it, host classes, post notices to own sections, decide appeals |
| Head (HOD) | Everything faculty do, plus oversight of every section under the courses they head |
| Admin | Org structure, roster import, staff accounts, approvals, policies, audit log, system health |

**Honest status**
- Built and tested by automated tests; runs in Docker on one machine.
- **Not deployed to real users.** Target numbers (20,000 accounts, 6,000 online) are design
  estimates, not observed load.
- The design assumed GPS-based attendance at first. That was removed (section 9) and replaced by
  teacher roll call.

---

## 2. Technology and why

| Layer | Choice | Reason |
|---|---|---|
| Language | TypeScript everywhere | The whiteboard permission rules and the request schemas must be identical in browser and server. One language makes that true by construction (ADR-0001). |
| API | NestJS 11 | Modules, dependency injection, guards and WebSocket gateways out of the box |
| Database | PostgreSQL 16 via Prisma 6 | Relational data, transactions for attendance and chat ordering, JSONB for canvas elements and policies |
| Realtime | Socket.IO + Redis adapter | Rooms, acknowledgements, reconnection; the adapter lets several API copies share one set of rooms |
| Cache / coordination | Redis 7 | Socket fan-out, live whiteboard state, rate limits, token revocation, job queues |
| Background jobs | BullMQ | Work that must survive a restart and be retried |
| File storage | S3-compatible (SeaweedFS locally) | Keeps large files out of the database; browsers upload directly with signed links |
| Video | LiveKit | Building a media server is out of scope |
| Web | React 18, Vite, Tailwind 4, TanStack Query, React Router | Single-page app; no SEO need, so no server rendering |
| Whiteboard | Excalidraw (drawing only) | Drawing tools are not the contribution; the sync and permission layer is ours |
| Validation | Zod, shared package | One schema validates on both sides |
| Tests | Jest (API), Vitest (web), Playwright (end to end), k6 (load) | |

**Repository layout (npm workspaces monorepo)**

```
apps/api              NestJS API (main.ts) and worker (main.worker.ts); Prisma schema, migrations, seed
apps/web              React app (installable PWA for Web Push)
packages/shared       Zod schemas, enums, policy schema, attendance maths, socket event names
packages/canvas-core  Pure whiteboard rules used by BOTH api and web
infra/                Docker Compose files, nginx, scripts
load-tests/           k6 scenarios
docs/                 Design documents, ADRs, review reports
```

Size: about 16,000 lines of API code, 22,000 of web code, 49 database models, 12 migrations.

---

## 3. System design

### 3.1 Capacity estimate (design numbers)

| Load | Arithmetic | Result |
|---|---|---|
| Concurrent sockets | 20,000 users × 30% online | ~6,000 |
| Chat writes | 20,000 × 50 msg/day ÷ 86,400 | ~12/s average, ~120/s peak |
| Chat storage | 1M msg/day × ~1 KB | ~1 GB/day |
| Roll-call burst | 200 class saves in ~60 s, ~60 marks each | ~3–4 saves/s |
| Whiteboard | ≤ 20 msg/s per user × 60 in a room | ≤ 1,200 small msg/s per room, worst case |
| Meetings | 30 rooms × 60 people | 1,800 media participants → separate media server |

**Conclusion drawn from the numbers:** request rates are small (one Postgres, one Redis are enough).
What forces more than one API copy is the 6,000 long-lived sockets and the availability target. Two
or three stateless API copies need a shared pub/sub, which is the measured reason Redis is there.
There are no microservices, read replicas, CDN or Kafka, because nothing in the numbers needs them.

### 3.2 Architecture

```mermaid
flowchart TB
  W[Web app - React PWA]
  NGX[Nginx - TLS, WebSocket upgrade]
  subgraph API["NestJS API, 2-3 identical copies"]
    HTTP[REST controllers]
    GW[Socket.IO gateway]
  end
  WK[Worker - same codebase, BullMQ processors]
  PG[(PostgreSQL)]
  RD[(Redis)]
  S3[(Object storage)]
  LK[LiveKit media server]
  W -->|HTTPS + WSS| NGX --> HTTP & GW
  W <-.->|WebRTC| LK
  W -->|signed upload / download| S3
  API --> PG & RD & S3
  API -->|tokens, room control| LK
  LK -->|signed webhooks| HTTP
  WK --> PG & RD & S3
```

### 3.3 Modular monolith (ADR-0001)

One application, sixteen feature modules: `auth, users, org, admin, attendance, meeting-attendance,
appeals, reports, dashboards, chat, media, announcements, notifications, meetings, canvas, ops`.

- The same code starts in two modes: `main.ts` (HTTP + WebSocket) and `main.worker.ts` (job
  processors only). No second repository.
- Modules talk through service classes, not each other's tables, so chat or canvas could be split
  out later.

*Why not microservices:* at this scale they add network failures, distributed transactions and
deploy overhead for no benefit. *Trade-off accepted:* a crash in one module takes down that copy, so
production runs at least two copies behind a health check.

### 3.4 Cross-cutting rules

| Concern | How it is done |
|---|---|
| Authentication | Global guard: every route needs a valid access token unless marked `@Public()` (deny by default) |
| Authorisation | Role check with `@Roles()`, then a **scope** check inside the service (does this teacher teach this section?) |
| Validation | Zod schema on every request body and every socket payload |
| Consistency | Database transactions; the audit row is written in the same transaction as the change |
| Idempotency | Chat `clientMsgId`, roll-call `requestId`, webhook event ids, deterministic job ids |
| Errors | One `AppError` type → `{ error: { code, message, details } }`; no stack traces to clients |
| Logging | Structured JSON; authorization headers and cookies redacted; request bodies never logged |
| Observability | `/health`, `/health/ready` (database, Redis, storage, LiveKit), `/metrics` (not public) |

---

## 4. Data model

49 Prisma models. Grouped:

| Group | Main tables |
|---|---|
| Identity | `organizations`, `users`, `roster_entries`, `otp_challenges`, `auth_sessions`, `push_subscriptions`, `user_settings`, `admin_flags` |
| Organisation | `org_units` (tree), `unit_members`, `subjects`, `teaching_assignments`, `teacher_courses`, `teacher_subjects`, `timetable_slots`, `roster_imports` |
| Chat | `conversations`, `conversation_members`, `messages`, `message_hides`, `user_blocks`, `message_reports`, `media` |
| Announcements | `announcements`, `announcement_targets`, `announcement_recipients`, `announcement_reads`, `announcement_acks`, `notifications` |
| Attendance | `attendance_sessions`, `attendance_records`, `attendance_appeals` |
| Meetings | `meetings`, `meeting_invites`, `meeting_bans`, `meeting_presence_events`, `presence_checks`, `presence_responses` |
| Whiteboard | `canvas_boards`, `canvas_elements`, `canvas_changes`, `canvas_blocked_users`, `canvas_snapshots` |
| Platform | `policy_versions`, `feature_flags`, `audit_logs`, `backup_runs` |

**Design points worth explaining**

- **The org tree** is stored as parent links plus a *materialised path* (`gehu/b-tech/cse/2023/a`).
  Ancestors and descendants are found with recursive SQL, so nothing depends on a fixed depth.
- **Database-level guarantees**, not only code checks:
  - `UNIQUE(conversation_id, seq)` — message order cannot have duplicates.
  - `UNIQUE(sender_id, client_msg_id)` — a resent message cannot be stored twice.
  - `UNIQUE(teacher_id, request_id)` — a class cannot be saved twice.
  - Partial unique index: one open appeal per record; one section chat per section.
  - **Audit log append-only trigger:** UPDATE and DELETE on `audit_logs` are refused by the database
    itself. The one exception allowed is the foreign key clearing `actor_id` when a user is deleted.
- **Snapshot tables.** `announcement_recipients` stores who a notice was sent to at posting time, so
  "seen by 80%" does not change when a student later moves section.
- **Multi-tenancy is prepared, not enforced everywhere.** Most tables carry `org_id`; some queries
  still assume one organisation (listed in section 19).

---

## 5. Identity, sign-up and sessions

### 5.1 Two kinds of account
Students and staff are separate categories that never mix (`docs/design/09-staff-accounts.md`).

| | Student | Staff (faculty, head, admin) |
|---|---|---|
| Created by | The student (sign-up + emailed code) | An admin |
| Placed by | Roster match, or admin approval into a section | Role chosen at creation |
| First password | Chosen at sign-up | Temporary, generated by the server, must be replaced at first sign-in |
| Role changes | None (section only) | Faculty ↔ head ↔ admin |

The server refuses a role change across the line with `ROLE_CATEGORY_LOCKED`. *Why:* a student
account, created by the student, must never be able to end up with staff powers.

### 5.2 Student sign-up
1. Student enters name, university email, password.
2. Server checks the domain and the email pattern (patterns are admin-configurable and validated so a
   bad pattern cannot break or freeze sign-up).
3. A 6-digit code is emailed. Only an HMAC of the code (with a server-side pepper) is stored.
4. On verify, the email is looked up in the **roster**:
   - found → account is ACTIVE, with name, enrollment ID and section taken **from the roster**, never
     from what the student typed; they are added to the section chat;
   - not found → account is PENDING until an admin approves it into a section;
   - enrollment ID in the email differs from the roster → account works, but is flagged for the admin.

**The code is bound to the browser.** `signup/start` returns a `flowId`; `verify` requires it. Without
this, someone could restart another person's sign-up with their own password and let the owner
confirm it with the emailed code.

### 5.3 Code (OTP) security
- Codes come from a cryptographic random source; 10-minute lifetime; single use.
- Wrong tries are counted **per email in Redis**, not on the code row, so asking for a new code does
  not give fresh tries.
- The try is reserved with an atomic increment **before** the comparison, so guesses sent in parallel
  cannot test more codes than the limit.
- 5 wrong tries → 15-minute lock. 8 codes per email per hour. A per-network limit on verification.

### 5.4 Staff accounts and temporary passwords
- Admin enters name and role. The email is suggested from the name (`Dr. Meera Joshi` →
  `meera.joshi@gehu.ac.in`).
- The server generates a 12-character password from an alphabet without look-alike characters.
- It is shown to the admin **once**, stored only as an argon2id hash, and never logged, audited or emailed.
- It expires after 7 days.
- **Forced change is enforced on the server:** while the flag is set, the access token carries a
  claim and the global guard refuses every route except "who am I", "set my password" and "sign out".
  Sockets are refused too. This is one check that covers every present and future route.

### 5.5 Sessions and tokens

| Token | Form | Lifetime | Stored where |
|---|---|---|---|
| Access | Signed JWT (HS256) | 15 minutes | Browser memory only (not localStorage, so a script injection cannot steal a long-lived credential) |
| Refresh | Random opaque string | 12 hours, or 30 days with "keep me signed in" | HttpOnly, SameSite=Lax cookie; only a hash in the database |

- **Rotation:** every refresh issues a new refresh token and retires the old one.
- **Reuse detection:** presenting a retired token means it was copied, so the whole session family is revoked.
- **30-second grace** for two tabs refreshing at once.
- **Instant revocation:** each access token carries a per-user version number; bumping it in Redis
  kills every earlier token within one request, instead of waiting 15 minutes.
- **Sign-in:** argon2id; a dummy verification runs for unknown emails so response time does not
  reveal whether an account exists; per-account lockout after 5 wrong tries.

---

## 6. Organisation structure and roster

- **Tree:** University → Course → Year → Section. Courses may nest under courses (up to three levels),
  so `B.Tech → B.Tech CSE → 2023 → A` works. A course holds either sub-courses or years, never both
  (ADR-0007). No schema change was needed, because the tree was already depth-agnostic.
- **Moving a unit** rewrites the paths of everything under it in one SQL statement; cycles, wrong
  child types and depth are validated on the server.
- **Creating a section** creates its section chat in the same transaction.
- **Teaching profile:** an admin sets each teacher's branches (courses) and the subjects they can
  teach. A class assignment (teacher × section × subject) is only allowed inside that profile.

### Roster import (CSV)
Two phases, so a bad file changes nothing:
1. **Validate** — every row is checked (domain, role, course/year/section exist, enrollment ID format
   and ownership, duplicates within the file) and a preview is returned. Only the import record is written.
2. **Commit** — a background job applies the valid rows in chunks of 100, one transaction per chunk,
   and reports progress over the socket.

- **Undo** restores section moves, class assignments and roster rows, newest import first. Undo data
  is saved after every chunk, so a crashed import can still be undone.
- **The roster never changes an existing account's role.** Before this rule, a "faculty" row for an
  admin demoted that admin.

---

## 7. Chat

**Types:** direct, group, section (one per section, membership follows the roster), broadcast
(read-only channel), meeting (lives with a class).

### How "no lost and no duplicate messages" is achieved
This is the part to be able to explain on a whiteboard.

1. The browser gives each message a `clientMsgId` (UUID) and stores it in an **outbox** in IndexedDB.
2. The server, in one transaction:
   `UPDATE conversations SET last_seq = last_seq + 1 … RETURNING last_seq` — the row lock makes
   sequence numbers gapless and ordered — then inserts the message with that `seq`.
3. `UNIQUE(sender_id, client_msg_id)` means a resend returns the existing message instead of creating
   a second one. So **resending is always safe**.
4. The server acknowledges to the sender and broadcasts to the conversation room.
5. On reconnect the client sends its last `seq` per open conversation and receives everything after
   it, paging until complete.

| Guarantee | Mechanism |
|---|---|
| No duplicates | Unique index on `(sender, clientMsgId)` |
| No gaps, strict order | Per-conversation `seq` from a locked counter |
| Nothing lost offline | Outbox in IndexedDB, resent on reconnect with backoff |
| Nothing missed while away | Sync by `seq` cursor |

**Read receipts** are two numbers per member (`last_delivered_seq`, `last_read_seq`) that only move
forward. "Read by N" is a count of members whose cursor is past the message, not a row per reader.

**Moderation:** report (five reasons, reporter not shown), mute with duration and reason, remove
member, admin queue. Post-mute and read-only are enforced inside the send transaction, not in the UI.

**Access:** every chat path, REST and socket, goes through one membership check that respects
`removed_at`. Removing someone also removes their open sockets from the room.

---

## 8. Announcements and notifications

- **Targeting** follows the tree. A notice sent to a year reaches everyone below it. Who may post
  where is computed by a pure function: admin anywhere, head inside their course, faculty to sections
  they teach. The server re-checks every target.
- **Recipient snapshot** at posting time (section 4), so statistics have a fixed denominator.
- **Must-acknowledge** notices track acknowledgement separately from "seen"; non-acknowledgers can be
  reminded, with a 6-hour cooldown claimed by a single conditional update so two clicks cannot send twice.
- **Feed is fan-out on read:** a user's units plus all ancestors are cached; the feed joins notices
  to those units. Cheap to post, and the read cost is bounded by tree depth.
- **Web Push** runs in the worker: per-category preferences, quiet hours in campus time, important
  notices bypass quiet hours, dead subscriptions are cleaned up. Push endpoints are restricted to
  HTTPS hosts on an allow-list to prevent the server being used to call internal addresses.

### File uploads (used by chat and announcements)
1. Client asks for an upload link; the server checks type, name and size against policy.
2. Browser uploads **directly to storage** with a signed link (the API never handles the bytes).
3. Client calls "complete". The server **moves the file to a key no client has a link for**, then
   checks real size, stored type and the first bytes (magic numbers).
4. Downloads are short-lived signed links, issued only after an access check. The served content type
   is **forced** to the verified one, and only images and MP4 open inline.

*Why move before checking:* the upload link stays valid for minutes, so a file checked in place could
be swapped afterwards. *Why force the type:* the signed upload cannot bind the uploader's
Content-Type header, so storage would otherwise serve a "PNG" as HTML.

---

## 9. Attendance (the core)

### 9.1 The design change
The first design used GPS: a geofence, a rotating projector code and device binding, with a decision
engine (ADR-0003). It was **removed** (ADR-0006). Reasons recorded: indoor GPS is 10–50 m off and
cannot see floors, it can be faked, and it collected location data. The replacement is simpler and
puts accountability on the teacher.

*Trade-off stated honestly:* proxy attendance is no longer prevented by technology. It is deterred by
accountability — every mark has a named decider, every change is audited, students can appeal.

### 9.2 Roll call and CSV import
- Teacher picks section, subject, date and time. Only their own assigned classes; anything else is 404.
- **Roll call:** the whole roster starts Present; the teacher taps only the exceptions (Absent, or
  Excused with a note).
- **CSV import:** one class per file. A preview shows matched rows, problems, and roster students
  missing from the file before anything is saved.
- Both paths send marks to the **same** create endpoint, so there is one set of rules.
- Server rules: every active roster student exactly once (else 422 listing duplicates, strangers,
  missing); class time not in the future and at most 14 days back.
- One transaction writes the session, one record per student and the audit row.
- **Idempotent save:** the form sends a `requestId`. A retry after a lost response returns the
  existing class. Without it, absentees were counted and notified twice.

### 9.3 Lifecycle

```
REVIEW  --finalize-->  FINAL  --admin unlock (with reason)-->  UNLOCKED  --finalize-->  FINAL
```

- In REVIEW the teacher may change marks; **every change needs a note** and is audited.
- FINAL is locked. Only an accepted appeal or an admin unlock can change it.
- **Race handled:** an edit locks the session row and re-checks the status inside its transaction, so
  an edit that started before "finalize" cannot write after it.

### 9.4 Who can see and change what
- Faculty: only sessions they took.
- Head: sessions in sections **under the courses they head**. A head who merely teaches one class in
  another course gets no head powers there.
- Admin: read-only, plus unlock.

### 9.5 Percentage maths
In `packages/shared/src/attendance-math.ts`, shared by API and web:
- `percent = present ÷ (present + review + absent)`. Excused and undecided marks are left out of the
  denominator.
- "Can miss N more" and "must attend the next N" are derived from the policy limit.
- Default warning limit is 75%, which matches the university's published minimum.
- Dates use fixed IST arithmetic so results do not depend on the server's timezone.

### 9.6 Appeals
- A student appeals an Absent or Review mark with a reason; one open appeal per record (partial unique index).
- The teacher accepts or rejects with a reply. Only the first decision counts (conditional update).
- Accept sets the mark to Present with `decided_by = APPEAL`, and only if the mark is still Absent or Review.

### 9.7 Export
CSV in a column profile set by policy. Every cell beginning with `= + - @` is escaped so a name
cannot run as a spreadsheet formula. Exports are rate limited.

---

## 10. Meetings (online classes)

- **Access modes:** section, course, whole organisation, or invite-only. One function decides who may
  join, and it is applied on every path (join token, socket join, detail, reminders, whiteboard).
- **Tokens:** the API issues a short-lived LiveKit token only after the access check. Identity is the
  user id. Students cannot publish data or share screens; the microphone grant follows the host's
  lock. The host token carries no room-admin grant; all admin actions go through the API so they are
  checked and audited.
- **Webhooks:** LiveKit calls back on join and leave. The signature is verified over the raw body,
  events are de-duplicated by id, and a banned or locked participant is re-enforced even if they hold
  an old token.
- **Host controls:** mute one or all, allow a microphone, remove (which also bans rejoining and
  removes them from the class chat), end for all.
- **Why LiveKit is a separate server:** media is heavy and specialised; if it goes down, chat,
  whiteboard and attendance keep working.

---

## 11. Shared whiteboard (ADR-0002)

**The problem.** Excalidraw provides drawing tools but no collaboration. Its official collaboration
server is end-to-end encrypted, so that server cannot read elements and cannot enforce who owns what.

**Why not a CRDT (Yjs).** CRDTs merge on every client. There is no single place to reject an
unauthorised change, so ownership would only be advisory. The requirement is enforcement.

**The design: the server is the single judge.**
1. The client sends only elements whose version grew, throttled to one batch per 50 ms.
2. For each element the server runs `decide()` from `packages/canvas-core`:
   blocked user? → new element allowed in this mode and authored by the sender? → incoming version
   higher than stored (else STALE)? → owner unchanged? → action allowed by the permission table?
3. Accepted elements are written with a **Redis Lua script** that checks the expected version and
   increments the board's sequence number in one atomic step.
4. Accepted → broadcast to the room. Rejected → the sender receives the server's copy and reverts.
5. A worker flushes the live board from Redis to Postgres about every 2 seconds and at meeting end.

| Mode | Students may |
|---|---|
| Host only | Nothing |
| Draw, edit own | Create, and change only their own elements |
| All full | Create and change anything |

**Why the rule function is a shared pure function.** The browser runs the same `decide()` to show
"you cannot edit this" instantly; the server runs it as the real guard. Being pure (no I/O), it has
an exhaustive unit-test matrix of mode × actor × action.

**Consequences:** first writer wins on a conflict, and all screens converge on the server's copy.
Every accepted change has a sequence number and an actor, so the activity log, catch-up after
reconnect and replay all come from one log.

---

## 12. Meeting attendance

- The host presses "Take attendance": the server snapshots who is connected and can run a **presence
  check** ("I'm here", 30/60/90 seconds).
- The deadline is the server's clock; the browser corrects its countdown for clock skew.
- A pure rule engine (`meeting-decision.engine.ts`) decides each student from the snapshot, the
  answer, and join/leave minutes: no-show, no response, left early, short stay, late join.
- A re-run keeps marks the teacher changed by hand.
- The result then uses the **same** review → finalize → export → appeal flow as roll call.
- A session cannot be finalized while any student is still undecided.

---

## 13. Reports and dashboards

- **Student:** percentage per subject and overall, trend, can-miss / must-attend, each record with a
  plain-language reason, own CSV.
- **Faculty:** section register per subject with a below-limit list and "warn" (de-duplicated per day).
- **Head:** course report across sections, weekly chart, below-limit list, CSV.
- Aggregates are computed in SQL with bound parameters; weekly buckets use IST.

---

## 14. Administration

- **Approvals:** pending sign-ups are approved into a section (students only) or rejected.
- **Users:** search with keyset paging, section moves (membership, chat and roster updated together),
  block and unblock, sign out everywhere, staff role changes, new temporary password.
- **Policies:** one versioned document (auth, meetings, attendance, export columns, retention, files,
  chat). Saving creates a new version and an audit row with the diff.
- **Feature switches:** chat, whiteboard, meeting attendance, push — each can be turned off live.
- **Audit log:** filter, search, export. Append-only at the database level.

---

## 15. Operations

- **Worker jobs:** retention purge, mute expiry, roster commit, canvas flush and snapshots, push
  fan-out, presence-check deadlines, nightly `pg_dump` backups and monthly restore tests.
- **Backups** run `pg_dump` through an argument array (no shell), upload to a bucket, and a restore
  test loads the dump into a scratch database.
- **Admin › System page:** service health, live counters, job queues, backup history, switches.
- **Health endpoints** for the load balancer; `/metrics` for Prometheus, blocked at nginx.

---

## 16. Security summary

| Threat | Defence |
|---|---|
| Stolen password database | argon2id hashes |
| Password guessing | Per-account lockout, per-network limit, generic error message |
| Code (OTP) guessing | Counter survives re-issue; atomic try reservation; per-hour issue cap |
| Stolen refresh token | Rotation with reuse detection revokes the family |
| Script injection stealing a session | Access token in memory only; refresh cookie is HttpOnly; no `dangerouslySetInnerHTML`; links limited to http/https |
| Reading someone else's data (IDOR) | Scope check in services; "not yours" returns 404, never 403, so existence is not leaked |
| Privilege escalation | Student/staff category lock; roster cannot change roles; temporary-password sessions restricted by the global guard |
| Malicious upload | Type allow-list, magic-byte check on a server-only copy, forced response type, never inline HTML |
| CSV formula injection | Cells starting with `= + - @` are escaped |
| Tampering with history | Audit log append-only by database trigger |
| SQL injection | Prisma and tagged templates only; no string-built SQL |
| Abuse | Redis rate limits on sign-in, codes, chat, whiteboard, exports, sync |
| Secrets | Environment variables only; `.env`, `infra/prod.env` and key files are git-ignored |

A full review found 66 issues on 27 Nov 2026 (`docs/reviews/2026-11-27-code-review.md`); what was
fixed and what was deferred is in `docs/reviews/2026-11-27-fix-status.md`.

---

## 17. Testing

| Kind | Tool | Count (27 Nov 2026) | What it covers |
|---|---|---|---|
| API unit | Jest | part of 298 | Pure engines: meeting decision, canvas rules, targeting, quiet hours, CSV, retention |
| API integration | Jest + Supertest | part of 298 | Real HTTP against a real test database and Redis: auth, admin, attendance, chat, announcements, meetings, canvas, reports, system |
| Shared | Jest | 31 | Email parsing, attendance maths, periods, org tree rules |
| Canvas rules | Jest | 53 | Full mode × actor × action matrix |
| Web | Vitest | 86 | Chat engine, paging helpers, mark reconciliation, components |
| End to end | Playwright | 6 journeys | Sign-up, roll call, CSV import, chat, must-acknowledge, canvas revert |
| Load | k6 | 3 scripts | Roll-call burst, chat, canvas room |

**What to say honestly**
- Integration tests use a separate database and Redis database, so they never touch dev data.
- The Playwright journeys were **not re-run** after the latest changes.
- **Measured load result:** roll-call burst on a development laptop — 200 of 200 saves, p95 97 ms
  (target was under 500 ms). That is one laptop, not a production measurement. Chat and canvas
  results are in `load-tests/README.md`.
- Several real-time fixes (late-joiner audio, rejoin after disconnect, two people editing one
  whiteboard element) are unit-tested at the logic level only and need a live two-person test.

**Examples of bugs the tests caught**
- Rejecting a pending sign-up always failed, because deleting the user tried to update the
  append-only audit log. The old test missed it because it created the user without an audit row.
- A first version of the OTP fix cleared the failure counter on lockout, letting in-flight guesses
  start again from one. A parallel-request test caught it.

---

## 18. Deployment

| File | Use |
|---|---|
| `infra/docker-compose.yml` | Development: only the backing services; API and web run on the host |
| `infra/compose.local.yml` | Whole stack in Docker on localhost (web at :8080, API behind `/api`) |
| `infra/compose.prod.yml` | One VM: Postgres, Redis, storage, migrate, API, worker, LiveKit, nginx with TLS and CSP |

- The API image is multi-stage, runs as a non-root user under `tini`, with production dependencies only.
- A `migrate` service applies migrations once before the API starts.
- nginx serves the built web app and proxies `/api/` and `/socket.io/` to the API, so the browser sees
  one origin (simple cookies, no CORS).

---

## 19. Limits and future work

**Not built**
- Native mobile app (the web app is responsive and installable).
- Meeting recording. Leave-approval workflow. Google sign-in.
- A campus level and explicit semesters in the org model (see `InternalGEHU.md`).

**Known and deferred** (from the fix-status report)
- Whiteboard size budget in Redis, and end-of-meeting races in the flush worker.
- Backups share the VM and credentials with the data; the app uses a database superuser.
- "Sign out other sessions" does not drop their live sockets.
- Some admin queries are not yet scoped by organisation (harmless with one university).

**Scale-up path, each with its trigger**

| When this is measured | Do this |
|---|---|
| `messages` over ~200 GB | Partition by month |
| Announcement feed p95 over 200 ms | Fan-out on write for large targets |
| Over ~10k sockets per copy | More API copies; split the realtime gateway out |
| Over ~50 busy whiteboards | Dedicated canvas service, sharded by board |
| Second university | Enforce `org_id` in every query |

---

## 20. Viva and interview questions

**Q1. Why a monolith and not microservices?**
The numbers (tens of requests per second, ~6,000 sockets) fit one codebase on two or three copies.
Microservices would add network failures and distributed transactions with no gain. Modules only
talk through services, so chat or canvas can be split later if measurement demands it.

**Q2. Why is Redis there? Is it just a cache?**
No. It is needed for four things that cannot work without shared state: Socket.IO fan-out across
copies, the live whiteboard with atomic version checks, rate limits and token revocation, and the
job queue. It is not used to speed up ordinary reads.

**Q3. How do you guarantee a chat message is never duplicated or lost?**
Client-generated id plus a unique index makes resending safe; a locked per-conversation counter gives
ordered, gapless sequence numbers; an IndexedDB outbox resends after reconnect; sync by sequence
cursor fetches what was missed. (Section 7.)

**Q4. Why not use a CRDT for the whiteboard?**
A CRDT merges on every client, so no single place can refuse an unauthorised edit. Ownership and
permission modes need enforcement, so the server decides and clients converge on its copy. The cost
is no offline editing and first-writer-wins on conflicts.

**Q5. Two people edit the same shape at the same time. What happens?**
Both send version N+1. The Lua script accepts the first, because the stored version was still N. The
second fails the version check, is marked STALE, and receives the winner's copy.

**Q6. How do access and refresh tokens work, and why two?**
A short access token limits the damage of theft and avoids a database hit per request. A long
refresh token, in an HttpOnly cookie and stored hashed, renews it. Rotation plus reuse detection
means a copied refresh token gets the whole session family revoked.

**Q7. A JWT cannot be revoked. How do you sign someone out immediately?**
Each token carries a per-user version number. On block, role change or "sign out everywhere" the
number is bumped in Redis; the guard compares it on every request. One Redis read per request buys
instant revocation.

**Q8. Why was GPS attendance removed?**
Indoor GPS is inaccurate by tens of metres, cannot tell floors apart, and can be faked. It also meant
collecting location data. Roll call is simpler and collects no location. The honest cost: proxy
attendance is deterred by accountability rather than prevented.

**Q9. What stops a teacher from quietly changing attendance later?**
Every change needs a note and writes an audit row in the same transaction. Finalized sessions are
locked. The audit table rejects UPDATE and DELETE at the database level, so even application bugs
cannot rewrite history.

**Q10. What is an IDOR and how do you prevent it?**
Reading or changing another user's object by guessing its id. Every service checks scope (ownership,
teaching assignment, membership, head-of) and answers 404 for "not yours", so existence is not
revealed. There are tests that try exactly this.

**Q11. Why validate on both client and server?**
The client check is for instant feedback. The server check is the security boundary, because a
client can be modified. Sharing the Zod schema means the two cannot drift.

**Q12. How does saving a roll call stay correct on a bad network?**
The form generates a request id once. The server has a unique index on (teacher, request id) and
returns the existing class for a repeat. So a retry is safe.

**Q13. What happens if the worker process is down?**
Queued jobs wait in Redis and run when it returns. Roll call needs no worker. Push notifications and
whiteboard flushes are delayed. Jobs are written to be safe when run twice.

**Q14. How is a file upload kept safe?**
Allow-list of types, direct upload to storage with a signed link, then the server moves the file to
a private key and checks size, stored type and magic bytes. Downloads force the verified content type.

**Q15. Why PostgreSQL and not MongoDB?**
The data is relational (users, sections, sessions, records) and correctness depends on transactions
and unique constraints. JSONB covers the two flexible parts: whiteboard elements and policies.

**Q16. What would you do differently?**
Model campus and semester from the start; decide the attendance approach before building the GPS
version; make every write endpoint idempotent from day one; add organisation scoping everywhere
rather than preparing for it.

**Q17. Is it production-ready?**
Not yet. It is well tested, but it has not run with real users, the load figures come from a laptop,
the backup and database-role setup needs hardening, and a few real-time fixes need a live test.

**Q18. What was the hardest bug?**
Good candidates, all real: the audit trigger blocking user deletion; the OTP counter being reset on
lockout; the whiteboard echo guard swallowing local edits; head scope leaking through sections a
head merely teaches in.

---

## 21. Where to find things

| Topic | File |
|---|---|
| Requirements and success metrics | `docs/design/01-problem-and-requirements.md` |
| Architecture and capacity | `docs/design/02-architecture.md` |
| Data model | `docs/design/03-data-model.md`, `apps/api/prisma/schema.prisma` |
| API contract | `docs/design/04-api-contract.md` |
| Decisions and alternatives | `docs/design/adr/0001` … `0007` |
| Roll-call design | `docs/design/07-roll-call-attendance.md` |
| Staff accounts | `docs/design/09-staff-accounts.md` |
| Review and fixes | `docs/reviews/` |
| Real university structure | `InternalGEHU.md` |
| Running and operating | `README.md`, `docs/runbook.md` |
| Progress log | `docs/PROGRESS.md` |
