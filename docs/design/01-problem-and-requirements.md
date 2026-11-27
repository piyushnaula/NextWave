# NextWave — Problem & Requirements

Source of truth: `docs/nextwave.md` (system design v1.1) + the 46 UI screens (`D:\Nextwave-UIUX`, specified in `docs/design/ui-screens/A–D.md`). Where they disagree, the resolution is recorded in `06-ui-decisions.md`. **M11:** GPS attendance and device binding were removed; physical-class attendance is teacher roll call or CSV import (`07-roll-call-attendance.md`, ADR-0006).

## Problem
- **Users:** GEHU students (~18k), faculty, heads of course, admin office. ~20,000 accounts, ~6,000 online at peak.
- **Current pain:** roll call takes 5–10 min per class and allows proxy; notices are scattered over WhatsApp/email/boards; Meet/Zoom let outsiders in, need extensions for attendance, and whiteboards have no accountability.
- **Why NextWave is better (testable):**
  1. *Accountable attendance* (M11) — the teacher takes roll call in the app (everyone starts Present, tap the absent ones) or imports a CSV; every record carries who decided and why, every change is audited, students see the reason and can appeal.
  2. *Accountable collaboration* — every canvas element has a verified owner; rule-breaking edits are reverted by the server and logged.
  3. *Closed + structured* — only roster-verified `@gehu.ac.in` users; groups and targeting mirror University → Course → Year → Section.
- **Success metrics:** roll call start→save < 60 s for a 60-student class (baseline: timed paper roll call) (M11); 100 % of rule-breaking canvas edits reverted; 0 lost/duplicate chat messages under reconnect tests.

## Functional requirements (MoSCoW)
FR numbers refer to `docs/nextwave.md` §6. "UI" = additional requirement found in the screens.

### Identity & access
| ID | Requirement | Priority |
|---|---|---|
| FR-1/2 | Sign-in only with `@gehu.ac.in`, enforced server-side | Must |
| UI-A1 | Email + password sign-in; sign-up and password reset verified by 6-digit email OTP (10 min TTL, resend, 5 wrong → 15 min lockout) | Must |
| FR-3 | Roster match on sign-up → role + section from roster; not in roster → PENDING until admin approves | Must |
| FR-4 | Enrollment ID parsed from email (configurable pattern) and compared to roster; mismatch → admin flag, attendance blocked, chat/announcements allowed | Must |
| ~~FR-5~~ | ~~Device linking, max 2 per student~~ — **removed in M11** (it only existed to stop proxy GPS marking) | — |
| UI-A2 | First-login onboarding: confirm roster details, notification preferences (2 steps; "link device" removed in M11) | Must |
| UI-A3 | Access-state pages: not GEHU, pending, ID mismatch, section restricted, 404 (device limit removed in M11) | Must |
| UI-A4 | Sessions: "keep me signed in", sign out everywhere, reset revokes other sessions, change password via OTP | Must |

### Organization & admin
| ID | Requirement | Priority |
|---|---|---|
| FR-6 | Org tree University → Course → Year → Section (create, rename, move, archive) | Must |
| FR-7 | Roster CSV import: validate → preview problems → commit → result + skipped-rows CSV → undo | Must |
| FR-8 | Section creation auto-creates the section chat; roster changes sync membership | Must |
| UI-O1 | Subjects catalogue; teaching assignments (teacher × section × subject); head assignment per course | Must |
| UI-O2 | Timetable slots per section (day, time, subject, teacher, room/online/lab) | Should |
| UI-O3 | Admin console: pending approvals (approve with role/section, reject), users & roles, ID mismatches | Must |
| UI-O4 | Versioned policies (auth, meeting, attendance, ERP CSV, retention, chat/files) applied to new sessions, audited (GPS and device policies removed in M11) | Must |
| UI-O5 | Audit log: search/filter/export; admin unlock of finalized attendance with reason | Must |
| UI-O6 | System page: service health, queue stats/retry, backups list, feature switches | Should |

### Chat
| ID | Requirement | Priority |
|---|---|---|
| FR-9 | Direct, group, section chats (+ read-only broadcast channel per course) | Must |
| FR-10 | Text, images, videos, files (≤ 25 MB, allow-list) via signed-URL upload | Must |
| FR-11 | Sent / delivered / read; group "read by N" | Must |
| FR-12 | No loss / no duplicates: clientMsgId idempotency, per-conversation seq, outbox, seq-based resync | Must |
| FR-13 | Report message (5 reasons, anonymous), moderator mute with duration + reason (system message), remove member, admin moderation queue | Must |
| UI-C1 | Reply, copy, delete-for-me, hide a person's messages, per-conversation notification mute, search, typing + online | Should |

### Announcements & notifications
| ID | Requirement | Priority |
|---|---|---|
| FR-14..16 | Post to units; visible to target + descendants; poster limited to permitted units (faculty → own sections, head → own course, admin → all) | Must |
| FR-17 | Priority, attachments, expiry, due date | Must |
| FR-18 | Seen stats against recipient snapshot; per-section breakdown | Must |
| §18.7 | Must-acknowledge + ack stats, remind non-acknowledgers, CSV of non-acks | Must |
| FR-19 | In-app notification inbox + Web Push; per-category prefs; quiet hours (IMPORTANT bypasses) | Must |

### Classroom attendance — roll call & CSV import (core, M11; replaces GPS attendance)
| ID | Requirement | Priority |
|---|---|---|
| RC-1 | Teacher takes attendance for a section + subject they are assigned to (others → 404): pick section, subject, date and time (prefilled from today's timetable slot or `?section&subject`) | Must |
| RC-2 | Roll call: whole roster starts Present; teacher taps A (absent) / E (excused, note required); search, live counts, all present / all absent | Must |
| RC-3 | CSV import, one class per file: downloadable template pre-filled with the roster (all `P`); columns `enrollment_id,name,status,note`; status `P/A/E` or full words, any case; ≤ 2 MB, ≤ 1,000 rows | Must |
| RC-4 | CSV preview before saving: matched rows, problems (missing ID, bad status, not in this section, listed twice) and roster students missing from the file → teacher marks them absent or present | Must |
| RC-5 | Marks must cover every active roster student exactly once (else 422 listing duplicates / strangers / missing); class time not in the future (5 min clock skew) and at most 14 days back | Must |
| RC-6 | Save & review (REVIEW) or Save & finalize (FINAL); records `decided_by TEACHER` with reason `ROLL_CALL` / `CSV_IMPORT`; audited; absent students get one notice; a second roll call the same day is allowed after a UI warning | Must |
| FR-26 | Review: present / absent / excused / add by hand, mandatory note (presets), audit | Must |
| FR-27/28 | Finalize locks; CSV export (ERP column profile); admin unlock (audited) | Must |
| ~~FR-20..25, UI-G1..G3, §12.3~~ | ~~GPS session, radius, rotating code, decision engine, attempts, extend/close, room presets, location purge~~ — **removed in M11** | — |

### Meetings, canvas, meeting attendance
| ID | Requirement | Priority |
|---|---|---|
| FR-29/30 | Create meeting (section / course / org / invite); join token only after server access check | Must |
| FR-31/32 | Audio, video, screen share, in-meeting chat; host mute one/all, remove (rejoin ban), end for all, hand raise / allow mic | Must |
| FR-33..39a | Excalidraw canvas, 3 modes, block/unblock, owner + last editor, clear + undo clear, soft delete + restore, revert with reason, export PNG/SVG | Must |
| UI-M1 | Canvas activity log, erased list, author view, live cursors | Must |
| FR-40..45 | Take meeting attendance: snapshot + optional presence check (30/60/90 s) + join/leave minutes → engine → review/finalize/CSV | Must |
| §18.3/4 | Post-meeting pack (attendance summary + canvas export to section chat) and canvas replay | Should |
| — | Canvas PDF export | Could |

### Reports, appeals, dashboards
| ID | Requirement | Priority |
|---|---|---|
| FR-46 | Student: % per subject, overall, trend, can-miss / classes-needed, explained records, own CSV | Must |
| FR-47 | Appeals (reasons: marked wrong, late, medical, network (meetings), other + text) on REVIEW/ABSENT; teacher accept/reject with reply; accepted → PRESENT (decided_by APPEAL) | Must |
| FR-48 | Section report (teacher) and course report (head) with below-threshold list (overall + per subject), warn, CSV | Must |
| UI-D1 | Student / faculty home dashboards: today's classes with the student's mark / "attendance taken" link (M11: no live attendance banner) | Must |

### Won't (this release)
- Native React Native app — Phase 2; the web app is responsive (M11: no student attendance phone flow any more).
- Meeting video recording ("Not recorded" is locked in policy UI).
- Approved-leave workflow (EXCUSED set by teacher only).
- Google Sign-In (see ADR-0004); FCM (Web Push covers web).

## Non-functional requirements
| ID | Category | Requirement (measurable) |
|---|---|---|
| NFR-1 | Chat latency | p95 send→receive < 300 ms on LAN at 120 msg/s |
| NFR-2 | Canvas latency | p95 change→seen < 150 ms on LAN |
| NFR-3 | Attendance (M11) | roll-call save p95 < 500 ms during a start-of-period burst (k6 `roll-call-burst.js`: 200 saves in ~1 min, < 1 % errors) |
| NFR-4 | Availability | 99.5 % in class hours; ≥ 2 API instances in production; `/health` |
| NFR-5 | Integrity | 0 lost/duplicate messages; attendance writes transactional; every attendance/role/canvas-admin change audited |
| NFR-6 | Security | argon2id passwords; access JWT 15 min + rotating refresh token (HttpOnly cookie) with reuse detection; RBAC + unit scope on every request; rate limits on login, OTP, chat, canvas, CSV exports |
| NFR-7 | Privacy (M11) | no location or device data collected at all; attendance evidence = teacher mark, note, meeting minutes |
| NFR-8 | Usability | teacher marks only the exceptions (absent / excused) in roll call; WCAG AA contrast; keyboard focus visible |
| NFR-9 | Maintainability | typed end to end, pure engines with unit tests, one-command local infra (`docker compose up`) |

## Constraints & assumptions
- Student PBL team; Windows dev machines with Docker Desktop and Node 24.
- Email pattern `name.ENROLLMENTID@gehu.ac.in` (student) and `first.last@gehu.ac.in` (staff) — **must be verified with real addresses**; both are policy-configurable.
- Numbers in §8 of the spec are estimates, to be replaced with pilot measurements.
- DPDP Act 2023 review with the university before real launch (non-code).
