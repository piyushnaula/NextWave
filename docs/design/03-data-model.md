# NextWave — Data Model (PostgreSQL via Prisma)

Extends `docs/nextwave.md` §12.1 with what the 46 screens need. Conventions: `uuid` PKs (`gen_random_uuid()`), `timestamptz`, snake_case table names (Prisma `@@map`), every user-owned query scoped by owner/unit. All tables carry `org_id` where multi-tenancy matters (Scale-up path).

**M11:** migration `20261022130000_m11_roll_call` deleted all GPS data and dropped `devices`, `room_presets` and `attendance_attempts`, the GPS columns and the `AttemptOutcome` enum; `20261022140000_m11_session_window` relaxed the session check to `closes_at >= opens_at`. See `07-roll-call-attendance.md` §5.

## ER overview
```mermaid
erDiagram
  organizations ||--o{ org_units : has
  org_units ||--o{ org_units : parent
  org_units ||--o{ unit_members : has
  users ||--o{ unit_members : in
  users ||--o{ auth_sessions : has
  roster_entries }o--|| org_units : section
  subjects ||--o{ teaching_assignments : taught
  org_units ||--o{ teaching_assignments : section
  users ||--o{ teaching_assignments : teacher
  conversations ||--o{ conversation_members : has
  conversations ||--o{ messages : has
  announcements ||--o{ announcement_targets : to
  attendance_sessions ||--o{ attendance_records : has
  attendance_records ||--o{ attendance_appeals : appealed
  meetings ||--o| canvas_boards : has
  meetings ||--o{ meeting_presence_events : logs
  canvas_boards ||--o{ canvas_elements : has
  canvas_boards ||--o{ canvas_changes : logs
```

## Identity & access
| Table | Columns (key ones) | Constraints / indexes |
|---|---|---|
| `organizations` | id, name, email_domain | — |
| `users` | id, org_id, email, name, password_hash, role `STUDENT\|FACULTY\|HEAD\|ADMIN`, status `PENDING\|ACTIVE\|BLOCKED`, blocked_reason, enrollment_id (from roster), email_enrollment_id (parsed), id_mismatch bool, department, role_overridden bool, onboarded_at, requested_at, approved_by, last_login_at, created_at | `UNIQUE(email)`, `UNIQUE(enrollment_id)` nullable, idx(status), idx(role) |
| `roster_entries` | id, org_id, email, name, enrollment_id, role, section_id?, department, import_id, active | `UNIQUE(org_id,email)`; the admin's truth for role/section — users are linked by email at sign-up and on every import |
| `otp_challenges` | id, email, purpose `SIGNUP\|RESET\|CHANGE_PASSWORD`, code_hash, payload jsonb (pending name + password_hash), attempts, expires_at, last_sent_at, consumed_at | idx(email,purpose); lockout counter in Redis `otp:lock:{email}` |
| `auth_sessions` | id, user_id, family_id, refresh_hash, remember bool, user_agent, ip, created_at, last_used_at, expires_at, revoked_at, replaced_by | `UNIQUE(refresh_hash)`, idx(user_id) |
| `push_subscriptions` | id, user_id, endpoint, p256dh, auth, created_at | `UNIQUE(endpoint)` |
| `user_settings` | user_id PK, notify_prefs jsonb (`attendanceOpen` — kept as the stored key, now means "attendance alerts" (M11) —, announcements, meetingPresence, chat, lowAttendance, appealNew, reviewWaiting, reportedMessage), quiet_enabled, quiet_start, quiet_end, faculty_defaults jsonb (timetablePrefill, notePresets, canvasMode, presenceCheck, postRecapToChat, camerasOffAtJoin; GPS window/radius/projector defaults removed in M11) | — |
| `admin_flags` | id, type `ID_MISMATCH\|ROSTER_DISPUTE` (`DEVICE_RESET` removed in M11), user_id, data jsonb, status `OPEN\|RESOLVED\|DISMISSED`, resolved_by, resolved_at, created_at | idx(type,status) |

## Organization
| Table | Columns | Constraints |
|---|---|---|
| `org_units` | id, org_id, parent_id?, type `UNIVERSITY\|COURSE\|YEAR\|SECTION`, name, short_name, path (`btech/2023/b`), archived_at | `UNIQUE(org_id,path)`, idx(parent_id). One UNIVERSITY root per org so targeting is uniform |
| `unit_members` | unit_id, user_id, member_role `STUDENT\|TEACHER\|HEAD` | PK(unit_id,user_id); students sit on SECTION units, heads on COURSE units |
| `subjects` | id, org_id, code, name, short_name | `UNIQUE(org_id,code)` |
| `teaching_assignments` | id, teacher_id, section_id, subject_id | `UNIQUE(teacher_id,section_id,subject_id)`; drives "teaches(section)" checks. Allowed only when the section's course is in `teacher_courses` and the subject in `teacher_subjects` |
| `teacher_courses` | teacher_id, course_id, created_at | PK(teacher_id,course_id), idx(course_id); the teacher's branches, admin-managed. Backfilled from existing assignments; roster faculty rows and roster sign-ups add them |
| `teacher_subjects` | teacher_id, subject_id, created_at | PK(teacher_id,subject_id), idx(subject_id); subjects the teacher can teach, admin-managed; same backfill |
| `timetable_slots` | id, section_id, subject_id, teacher_id, day_of_week (1–7), start_time, end_time, mode `IN_PERSON\|ONLINE\|LAB`, room_name (`room_preset_id` dropped in M11) | idx(section_id, day_of_week), idx(teacher_id, day_of_week) |
| `roster_imports` | id, uploaded_by, file_name, status `VALIDATED\|COMMITTING\|COMMITTED\|UNDONE\|FAILED`, totals jsonb, problems jsonb, undo jsonb, created_at, committed_at, undone_at | — |

## Chat
| Table | Columns | Constraints |
|---|---|---|
| `conversations` | id, type `DIRECT\|GROUP\|SECTION\|BROADCAST\|MEETING`, unit_id?, meeting_id?, title, short_title, read_only, direct_key (sorted user pair), created_by, last_seq bigint, last_message_at | `UNIQUE(direct_key)`, `UNIQUE(unit_id) WHERE type='SECTION'`, idx(last_message_at) |
| `conversation_members` | conversation_id, user_id, role `MEMBER\|MOD\|OWNER`, last_read_seq, last_delivered_seq, notify_muted_until, post_muted_until, muted_by, mute_reason, joined_at, removed_at | PK(conversation_id,user_id), idx(user_id) |
| `messages` | id, conversation_id, seq, sender_id?, client_msg_id, type `TEXT\|IMAGE\|VIDEO\|FILE\|SYSTEM`, body, media_id?, reply_to_id?, created_at, edited_at, deleted_at, removed_by? | `UNIQUE(conversation_id,seq)`, `UNIQUE(sender_id,client_msg_id)`, idx(conversation_id,seq) |
| `message_hides` | user_id, message_id | PK — "delete for me" |
| `user_blocks` | user_id, blocked_user_id, created_at | PK — "hide this person's messages for me" |
| `message_reports` | id, message_id, reporter_id, reason `SPAM\|ABUSE\|CHEATING\|HARMFUL_FILE\|OTHER`, details, context jsonb (captured text + 2 neighbours), status `OPEN\|REMOVED\|MUTED\|KICKED\|DISMISSED`, handled_by, handled_at, created_at | `UNIQUE(message_id,reporter_id)`, idx(status) |
| `media` | id, owner_id, storage_key, file_name, mime_type, size_bytes, purpose `CHAT\|ANNOUNCEMENT`, status `UPLOADING\|READY\|BLOCKED`, blocked_reason, created_at | idx(owner_id) |

## Announcements & notifications
| Table | Columns | Constraints |
|---|---|---|
| `announcements` | id, author_id, sender_label ("HOD Office"), title, body, priority `NORMAL\|IMPORTANT`, requires_ack, due_at?, expires_at?, recipient_count (snapshot), created_at, edited_at, last_reminded_at (6 h cooldown claim) | idx(created_at) |
| `announcement_targets` | announcement_id, unit_id | PK, idx(unit_id) |
| `announcement_recipients` | announcement_id, user_id, section_id? | PK, idx(user_id). Snapshot at post time: stats denominators, reminders and the non-ack list never drift when the roster changes. Rule: section/year targets → students below; course/university targets also reach staff below; university → every active account; author, pending and blocked excluded |
| `announcement_attachments` | announcement_id, media_id | PK |
| `announcement_reads` | announcement_id, user_id, read_at | PK |
| `announcement_acks` | announcement_id, user_id, ack_at | PK (separate from reads — §18.7) |
| `notifications` | id, user_id, category `ATTENDANCE\|ANNOUNCEMENT\|MEETING\|CHAT\|APPEAL\|SECURITY\|SYSTEM`, title, body, link, data jsonb (`kind`, e.g. `attendance_absent` since M11; old `attendance_open` rows deleted), read_at, created_at | idx(user_id, created_at desc) |

Feed query (fan-out on read): `unit_ids = user's units ∪ all ancestors` (cached in Redis `units:anc:{userId}`, invalidated on membership change) → `announcements JOIN targets WHERE unit_id = ANY($1)`.

## Attendance (roll call, CSV import and meeting share these tables) (M11)
| Table | Columns | Constraints |
|---|---|---|
| `attendance_sessions` | id, section_id, subject_id, teacher_id, mode `ROLL_CALL\|CSV_IMPORT\|MEETING`, meeting_id?, opens_at, closes_at, closed_at, status `REVIEW\|FINAL\|UNLOCKED`, finalized_at, finalized_by, unlocked_by, unlock_reason, policy jsonb (snapshot), roster_count, created_at | idx(section_id, opens_at), idx(teacher_id, opens_at), idx(status, closes_at), `UNIQUE(meeting_id)` (one session per meeting; NULL for roll call / import), CHECK `closes_at >= opens_at`. Roll call / import: `opens_at = closes_at = classAt` (the class time chosen by the teacher), born REVIEW or FINAL; `policy` keeps `lowWarningPct` and, for imports, `fileName`. MEETING sessions are born REVIEW; `policy` also keeps the meeting thresholds and `classMinutes` of the latest decision |
| `attendance_records` | session_id, student_id, status `NOT_MARKED\|PRESENT\|REVIEW\|ABSENT\|EXCUSED`, decided_by `SYSTEM\|TEACHER\|APPEAL\|ADMIN`, reason_codes text[], note, join_at, leave_at, total_minutes, presence_check `ANSWERED\|MISSED\|NOT_ASKED`, is_guest, updated_at, updated_by | PK(session_id,student_id), idx(student_id). Roll call / import records: `decided_by TEACHER`, reason code `ROLL_CALL` or `CSV_IMPORT`, note required for EXCUSED |
| `attendance_appeals` | id, session_id, student_id, reason_code `MARKED_WRONG\|LATE\|MEDICAL\|NETWORK\|OTHER`, reason, status `OPEN\|ACCEPTED\|REJECTED`, teacher_reply, decided_by, created_at, decided_at | partial `UNIQUE(session_id,student_id) WHERE status='OPEN'` (race guard); the service allows one appeal per class in total (a rejection is final). Old `BATTERY/GPS/NO_PHONE` codes were mapped to `OTHER` by the M11 migration. Seeded history sessions carry `policy.seed = 'seed-history'` |

Removed in M11: `attendance_attempts`, `room_presets`, `devices`; session columns `code_enabled, center_lat, center_lng, center_accuracy_m, radius_m, code_secret, code_interval_s, room_preset_id, room_label`; record columns `distance_m, accuracy_m, device_id, lat, lng, location_purged_at, submitted_at, attempts_used`; `users.has_smartphone`, `auth_sessions.device_id`, `timetable_slots.room_preset_id`; `SessionStatus.OPEN`; the partial "one open session per section" index.

`NOT_MARKED` is kept in the enum but roll call / import never write it (every student is marked). Percentages: present = PRESENT; denominator excludes EXCUSED; REVIEW counts as not present (matches UI copy "count as absent until changed").

```mermaid
stateDiagram-v2
  [*] --> REVIEW: Save & review (roll call / CSV) · meeting attendance taken
  [*] --> FINAL: Save & finalize
  REVIEW --> FINAL: finalize (teacher)
  FINAL --> UNLOCKED: admin unlock (reason, audited, teacher notified)
  UNLOCKED --> FINAL: finalize again
  FINAL --> FINAL: appeal accepted (record → PRESENT, decided_by APPEAL)
```

## Meetings
| Table | Columns | Constraints |
|---|---|---|
| `meetings` | id, host_id, unit_id?, subject_id?, title, access `SECTION\|COURSE\|ORG\|INVITE`, canvas_mode, status `SCHEDULED\|LIVE\|ENDED`, media_room_name, starts_at, duration_min, started_at, ended_at, cameras_off_at_join, presence_check_default, post_pack_to_chat | idx(unit_id, starts_at), idx(host_id) |
| `meeting_invites` | meeting_id, user_id | PK |
| `meeting_bans` | meeting_id, user_id, by, at | PK — removed participants cannot rejoin |
| `meeting_reminders` | meeting_id, user_id, created_at | PK, idx(user_id) — "Remind me" (push 10 min before start) |
| `meeting_presence_events` | id, meeting_id, user_id, event `JOIN\|LEAVE\|CHECK_OK`, at, source_event_id | `UNIQUE(source_event_id)` (webhook de-dupe), idx(meeting_id,user_id,at) |
| `presence_checks` | id, meeting_id, session_id, run_no, with_check, answer_s, started_at, deadline_at, decided_at, snapshot jsonb {connected[], reconnecting[], guests[], source `livekit\|events`, leftEarlyPct, shortStayMin, reconnectGraceS, showGuests} | idx(meeting_id). A run is open while `decided_at` is NULL; the conditional `decided_at` flip is the one-time claim; the latest decided run drives recomputes |
| `presence_responses` | check_id, user_id, answered_at, latency_ms | PK (idempotent answers). Guests are never stored as attendance records |

## Canvas
| Table | Columns | Constraints |
|---|---|---|
| `canvas_boards` | id, meeting_id, mode, last_seq, snapshot_key?, snapshot_seq? | `UNIQUE(meeting_id)` |
| `canvas_elements` | board_id, element_id, owner_id, type, version, data jsonb, is_deleted, deleted_by, updated_by, blocked_tries, created_at, updated_at | PK(board_id,element_id) |
| `canvas_changes` | board_id, seq, element_id?, actor_id, action `CREATE\|UPDATE\|DELETE\|RESTORE\|CLEAR\|UNDO_CLEAR\|MODE_CHANGE\|BLOCK_USER\|UNBLOCK_USER\|REJECTED`, version, reason, data jsonb, at | PK(board_id,seq) |
| `canvas_blocked_users` | board_id, user_id, blocked_by, at | PK |
| `canvas_snapshots` | id, board_id, seq, kind `CLEAR\|PERIODIC\|FINAL`, storage_key, created_by, at | idx(board_id, seq) |

Redis live state per board (ADR-0002, `canvas.store.ts`): `cv:{b}:meta` (hash: meetingId, hostId, mode, lastClear), `cv:{b}:el` (hash id→`{el, ownerId, updatedBy, at, deletedBy?, clearedBySeq?}`), `cv:{b}:ver` (hash id→version, the CAS key), `cv:{b}:seq` (counter), `cv:{b}:log` (list of entries awaiting flush), `cv:{b}:dirty` (element ids to upsert), `cv:{b}:blocked` (set), `cv:{b}:rej` (rejection counts per element), `cv:{b}:loading` / `cv:{b}:flushlock` (short locks), plus `cv:active` (boards with work). One Lua script applies the per-element compare-and-set, the seq increment and the log append atomically; the `canvas-flush` job (every 2 s) moves log + dirty elements to Postgres (updates within 500 ms collapsed); the meeting's end writes a `FINAL` snapshot and drops the keys. `canvas_boards.mode` and `meetings.canvas_mode` are kept equal when the host changes the mode.

## Admin & platform
| Table | Columns | Constraints |
|---|---|---|
| `policy_versions` | id, org_id, version, data jsonb (full key list in `06-ui-decisions.md` §Policies), created_by, created_at | `UNIQUE(org_id,version)`; active = max(version) |
| `feature_flags` | key (`chat`, `canvas`, `meeting_attendance`, `push`; `gps_attendance` removed in M11), enabled, updated_by, updated_at | PK(key) |
| `audit_logs` | id, actor_id?, action (`attendance.roll_call`, `attendance.csv_import`, `attendance.record.update`, `attendance.finalize`, `attendance.unlock`, `user.role.change`, `user.approve`, `policy.update`, `canvas.clear`, `roster.import.commit`, …), entity_type, entity_id, before jsonb, after jsonb, note, ip, at | idx(at desc), idx(entity_type,entity_id), idx(actor_id); append-only (no update/delete in code) |
| `backup_runs` | id, kind `BACKUP\|RESTORE_TEST`, status `running\|ok\|failed\|pruned`, size_bytes, location (`s3://bucket/key`), started_at, finished_at, note | written by the worker's backup / restore-test jobs (M10); a `running` row older than 2 h is treated as crashed; dumps beyond the newest 14 are deleted and marked `pruned` |

## Key invariants (enforced in code + tests)
1. A roll call / CSV import has exactly one record per active roster student at save time (no strangers, gaps or duplicates) (M11).
2. Only the teacher assigned to (section, subject) creates its roll calls; class time ≤ now + 5 min and ≥ now − 14 days (M11).
3. Records of a FINAL session change only through appeal accept or after admin unlock.
4. Canvas element `owner_id` never changes after CREATE.
5. `messages.seq` is gap-free and strictly increasing per conversation (row-locked increment).
6. Every teacher/admin change to attendance writes an `audit_logs` row in the same transaction.
7. ~~Raw `lat/lng` purge~~ — no location data is stored since M11.
