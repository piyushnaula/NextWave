# NextWave — UI Implementation Decisions

Detailed per-screen specs (layout, exact copy, data, actions): `ui-screens/A-auth-student.md`, `B-attendance.md`, `C-announce-reports-meetings.md`, `D-meeting-attendance-admin.md`. Original HTML: `D:\Nextwave-UIUX\Nextwave-UIUX\screens`. This file records **how the build interprets them**. **M11:** the GPS attendance screens (StartAttendance GPS setup, LiveCode projector, MobileAttend ×5, room presets, device screens) were removed; see `07-roll-call-attendance.md` and decisions 53–58 below.

## Design system ("Paper & Ink")
- Tokens → CSS variables in `apps/web/src/styles/tokens.css`: `--paper #f4f2ea`, `--surface #fffefb`, `--ink #15161c`, `--ink-2 #3f3e39`, `--muted #6f6c62`, `--lime #ddf75b`, `--lime-soft #f1fcc0`, `--sand #ebe8dc`, `--coral #ff5b3a`, `--danger #c63b20`, `--danger-bg #fff0ec`, `--warn #8a5a00`, `--warn-bg #fff5dc`, `--warn-line #f3d48a`, `--ok #0b6e53`, `--ok-bg #e3f6ef`, `--ok-line #a9e1cd`, `--live #0f9d77`, `--blue #3d44f0`, `--blue-ink #2b31b8`, `--blue-bg #eef0ff`, `--line rgba(21,22,28,.12)`.
- Fonts: Fraunces (display), Inter (body), JetBrains Mono (labels/buttons/badges), Caveat (canvas hand text) — self-hosted via `@fontsource` packages (campus Wi-Fi, no CDN dependency).
- The designer's classes are ported **verbatim** into `styles/nw.css` (`card, soft, label, mono, disp, muted, chip, badge b-ok|b-warn|b-bad|b-mute|b-ink|b-blue, hl, btn btn-p|btn-g|btn-m|btn-d|btn-sm, input, nav(.on), count, row, bar, stat, num, sub, dot, lift, flash, pop, tg, sel, step, tool, tag, toast, modal`) so markup can match the HTML 1:1; Tailwind is used for layout utilities. Wrapped by React components (`Button`, `Badge`, `Card`, `StatTile`, `PageHeader`, `SegmentedControl`, `TabPills`, `DataTable`, `Dialog`, `Toast`, `Stepper`, `OtpInput`, `ToggleRow`, `ProgressBar`, `CountdownRing`, `Avatar`, `EmptyState`).
- Shells: `StudentShell`, `FacultyShell` (faculty + head), `AdminShell`, `MeetingShell` (top bar, no sidebar), `AuthShell` (centred card). (`GeoSchematic`, `MobileShell` and `ProjectorShell` existed only for GPS attendance — removed in M11.) Nav counts come from `GET /me/badges` + `badges:update` socket event.
- Missing designs (loading, empty, error states, wrong-password copy) are built in the same visual language; new copy is listed in each feature's PR notes.

## Route map
| Screen | Route | Roles |
|---|---|---|
| Main | `/login` | public |
| Signup | `/signup`, `/reset-password` | public |
| AccessStates | `/access/not-gehu`, `/access/pending`, `/access/mismatch`, `/access/restricted/:meetingId`, `*` (404), `/access` | public/any |
| Onboarding | `/onboarding` | first login |
| StudentHome | `/home` | student |
| Chat + ChatActions | `/chat`, `/chat/:id` (+ dialogs) | all |
| Announcements | `/announcements`, `/announcements/:id` | all |
| MyAttendance | `/attendance/me` | student |
| Notifications | `/notifications` | all |
| Settings | `/settings` | student (faculty uses FacultySettings) |
| ~~MobileAttend Open/Code/Present/Review/Out~~ | ~~`/attend`, `/attend/:sessionId`~~ — removed in M11 | — |
| StudentMeetings | `/meetings` (student variant) | student |
| StudentCanvas / PresenceCheck | `/meetings/:id/room` (student room, canvas tab, presence modal) | student |
| FacultyHome | `/faculty` | faculty, head |
| TakeAttendance (M11; replaces StartAttendance) | `/faculty/attendance/new` (`?section&subject`, `?mode=csv`) — tabs Roll call \| Import CSV | faculty, head |
| ~~LiveCode~~ | ~~`/faculty/attendance/:id/live`~~ — removed in M11 | — |
| ReviewAttendance | `/faculty/attendance/:id/review` (and `/faculty/review` → oldest pending) | faculty, head |
| SessionSummary | `/faculty/attendance/:id` | faculty, head, admin |
| Sessions | `/faculty/sessions` | faculty, head |
| Appeals | `/faculty/appeals` | faculty, head |
| SectionReport | `/faculty/sections` | faculty, head |
| ComposeAnnouncement / AnnouncementStats | `/faculty/announce`, `/faculty/announce/:id/stats` | faculty, head, admin |
| Reports | `/reports` | head (course), faculty (own sections), admin |
| FacultySettings | `/faculty/settings` | faculty, head |
| Meetings (faculty) | `/faculty/meetings` | faculty, head |
| MeetingRoom / MeetingCanvas / CanvasActivity | `/meetings/:id/room` (host), `?view=canvas`, `/meetings/:id/canvas/activity` | host |
| MeetingTakeAttendance / MeetingAttendance | modal in room, `/meetings/:id/attendance` | host |
| MeetingRecap | `/meetings/:id/recap` | host, participants (no attendance for students) |
| Admin* | `/admin`, `/admin/users`, `/admin/users/:id`, `/admin/org`, `/admin/roster`, `/admin/moderation`, `/admin/audit`, `/admin/policies`, `/admin/system` | admin |

## Resolved contradictions (screens vs spec vs each other)
| # | Issue | Decision |
|---|---|---|
| 1 | Spec says Google Sign-In; every screen uses email + password + email OTP | Build email/password/OTP (ADR-0004) |
| 2 | Phone (390 px) screens vs Phase-2 native app | Mobile-web routes now; native app = future work (ADR-0005) |
| 3 | ~~Re-try after REVIEW / OUT_OF_RANGE~~ | *Superseded by M11 (GPS attendance removed).* |
| 4 | ~~Shared device: only the 2nd student flagged~~ | *Superseded by M11 (GPS attendance removed).* |
| 5 | EXCUSED status | Added; excluded from % denominator; ERP status words gain `EXCUSED`/`E` and REVIEW exports as ABSENT/`A` (configurable) |
| 6 | Finalize with REVIEW left | Allowed after confirm; REVIEW stays and counts as not present; changes afterwards only via appeal or admin unlock |
| 7 | ~~Code can be switched off~~ | *Superseded by M11 (GPS attendance removed).* |
| 8 | ~~End now / +1 min~~ | *Superseded by M11 (GPS attendance removed).* |
| 9 | ~~Student map would reveal teacher centre~~ | *Superseded by M11 (GPS attendance removed).* |
| 10 | ~~"Nothing was saved" vs late evidence~~ | *Superseded by M11 (GPS attendance removed).* |
| 11 | ~~LiveCode "Responded" ignores out-of-range~~ | *Superseded by M11 (GPS attendance removed).* |
| 12 | "Attend next 3" / "can miss 0" maths wrong | Server computes `classesNeeded = ceil((P·t − p)/(1−P))`, `canMiss = floor(p/P − t)`; copy templated |
| 13 | Meeting rule precedence (left early / short stay / reconnect) | never joined → ABSENT(NO_SHOW); connected or reconnecting (≤ 30 s grace) at snapshot → answered ? PRESENT : REVIEW(NO_RESPONSE) (check off ⇒ PRESENT); not connected → ≥ X % ? REVIEW(LEFT_EARLY) : REVIEW(SHORT_STAY); then total < Y min downgrades PRESENT → REVIEW(SHORT_STAY); guests listed separately, not counted |
| 14 | "Left early ok if ≥ 70 %" wording | Label kept; behaviour = REVIEW(LEFT_EARLY) per spec; tooltip explains |
| 15 | Presence timer hard-coded 60 s; "said I'm here" with check off | Timer uses chosen answer time; no-check copy "{n} in the call → present" |
| 16 | "Run again" → multiple snapshots | Each run stored; latest run recomputes SYSTEM-decided records only, teacher edits kept |
| 17 | Finalize while meeting live | Allowed; later joins don't change a FINAL session |
| 18 | Roster import & missing sections | Unknown section = invalid row ("Section D does not exist. Create it first."); sections only created in Org screen (which auto-creates chat) |
| 19 | Role from roster vs manual role pick | Roster import sets role; admin can override, override stored on user + audited; next import shows a "role differs" warning instead of silently overwriting; only admins can grant ADMIN |
| 20 | Duplicate settings (feature switches, retention; device limit removed in M11) | One source: `policy_versions` for settings, `feature_flags` for switches; other screens read the same data |
| 21 | Faculty sees "Reports" | Scoped to own sections; head sees whole course; admin all |
| 22 | Compose year checkbox for faculty | Select-all over permitted child sections; stored targets are sections. Year/Course/University targets for head (own course) / admin |
| 23 | Host "Unmute" | Becomes "Allow mic" (grants `canPublish`); never force-unmute |
| 24 | Canvas blocking UI vs revert | Both: tools disabled client-side and server reverts as safety net |
| 25 | Canvas export during meeting | PNG/SVG export client-side anytime (Excalidraw utils); PDF = Could |
| 26 | "Create meeting" for future time | Future → back to list with "Start" when due; "Start now" → room |
| 27 | Section picker for COURSE/ORG access | COURSE → course picker; ORG → no picker; INVITE → people picker |
| 28 | "Change password" vs Google | Kept (email/password auth) — OTP-gated |
| 29 | Destructive actions without confirm | Confirm dialog for End for all, Remove participant, Sign out everywhere, mode switch to Host only, Finalize, Unlock |
| 30 | Demo-only controls (Preview as, variant switchers, "Try the demo again", hard-coded code 482913) | Not shipped; "Preview as" chips appear only when `VITE_DEMO=1` with seeded demo accounts |
| 31 | "Recap & replay" | Canvas replay from change log; no video recording |
| 32 | Mock numbers that don't reconcile | All values computed from data; seed data designed to be self-consistent |
| 33 | Meeting attendance for non-section meetings | Only SECTION-access meetings with a subject (one roster). Others: button disabled, API 422 with the reason |
| 34 | Short-stay rule while the class is live | Bar = min(short-stay minutes, left-early % × class so far); recomputed with the full class at the end. The rules strip shows the bar actually used |
| 35 | Someone who joined after the snapshot | New reason LATE_JOIN → review (“Joined after the snapshot”), not “left early” |
| 36 | Replay without full history | Steps through creates / erases / restores / clears; each element drawn in its last saved shape (moves are not animated); > 300 steps grouped |
| 37 | Canvas PDF + chat post | Exports render in the browser (PDF via print); the chat post links to the recap and quotes the board's own text as highlights (no AI) |
| 38 | Replay autoplay looped forever | Stops on the last step; Play again restarts |
| 39 | Appeal window and repeats | 14 days after the class; one appeal per class (a rejected appeal is final; admin unlock remains) |
| 40 | Which sessions count where | Student views and section registers: every saved session (REVIEW counts as absent until decided; since M11 nothing is ever open). Course reports: finalized sessions only (as designed) |
| 41 | "Semester" without a term table | Jan–Jun / Jul–Dec in campus time (IST); weeks start Monday 00:00 IST |
| 42 | "Warn below 75%" target | Direct notifications to the students below the limit (not a section notice); recomputed server-side; once per student per scope per day |
| 43 | Appeal evidence privacy | Only facts from the class window: how the mark was recorded (roll call / CSV file name + class time, M11), meeting minutes and presence check, chat message count (never content), the teacher's note |
| 44 | What retention deletes | Locations: none stored since M11 (the location purge job was removed). Chat: messages older than 1–2 years deleted; their files go in the hourly cleanup. Canvas "1 semester" = a rolling 6 months after the meeting ended (not "until term ends", so a 30 June board survives 1 July). Each run is audited |
| 45 | "Uptime · class hours" | No academic calendar table: class hours are Mon–Sat 08:00–18:00 IST; a minute is "up" when an API copy is alive and Postgres answers; counted per IST month; "—" before the first sample |
| 46 | Switches on AdminSystem vs our keys | Chat, Shared canvas (now enforced on join + every change), Meeting attendance, Push (GPS attendance switch removed in M11). There is no "Meetings (video)" switch: the room's chat and canvas ride on joining, so LiveKit trouble is shown by the amber banner instead of switching meetings off |
| 47 | Jobs table rows | Real jobs only (meeting decision, push, canvas save, roster, reminders, recap, retention ×3, cleanup, mutes, backup, restore test). CSV export and media checks run inline (no queue), so they have no row. *Retry* only for jobs safe to repeat; *See* shows reasons, never job data |
| 48 | Restore test feedback | Button states: Run restore test → Restoring to test server… → ✓ passed / ✕ failed — see note; amber after 30 days, red when the last one failed; plus "Back up now" for before risky changes |
| 49 | CSP vs canvas export | Strict CSP without `unsafe-eval`: Excalidraw's font subsetting (Emscripten) is blocked, so exported SVGs link the fonts instead of embedding a subset; PNG export and the live board are unaffected |
| 50 | No per-IP limits at the edge | Campus Wi-Fi is a few NAT addresses; limits stay per user/account in Redis (runbook §7). Only unauthenticated flows use (high) IP limits |
| 52 | Meeting media | LiveKit server pinned to the SDK's generation (v1.13.x ↔ livekit-client 2.22; the old 1.9 server made every publish time out and the client rejoin every ~15 s). Cameras capture 540p with 180p/360p simulcast; screen share 1080p at 15 fps. Camera/mic/screen failures say why and what to do (site blocked, Windows blocked, busy in another app, not found, needs https/localhost); closing the screen picker is not an error |
| 51 | Who decides what a teacher teaches | Teachers sign themselves up (own password, OTP) but never choose their classes. The admin sets **branches** (one or more courses) and **can teach** subjects on the teacher's profile (Admin › Users › teacher › Teaching), then assigns classes (subject × sections). Approval of a faculty/head offers "Approve & set teaching". Org structure's section card lists only teachers of that branch and their can-teach subjects. Roster faculty rows grant branch + subject automatically |
| 53 | Roll call default (M11) | Whole roster starts **Present**; the teacher taps A / E per student (P/A/E segmented control), with search, live Present/Absent/Excused tiles and "All present" / "All absent". Faster than marking everyone, since most students are present |
| 54 | Save buttons (M11) | **Save & review** → review page (records editable with a note) and **Save & finalize** → summary page (locked). Excused needs a reason (note presets offered); save is blocked until every excused student has one |
| 55 | Class time (M11) | Date + time pickers prefilled from today's timetable slot (or `?section&subject`, else the first assignment); a class in the future or more than 14 days back is refused in the UI and by the API ("only an admin can add older classes") |
| 56 | Second roll call the same day (M11) | Allowed (double periods) — amber callout "already taken today at …" with an *Open it* link before saving |
| 57 | CSV import flow (M11) | One class per file: 1 · Download template (roster, everyone `P`) → 2 · Upload → 3 · Check: "N of M students matched", skipped rows with row number + problem (missing ID, bad status, not in this section, listed twice), and roster students missing from the file with a choice *Mark them absent* (default) / *Mark them present*; then the same Save & review / Save & finalize. Problem rows never block the import |
| 58 | Student side after GPS removal (M11) | Students never mark attendance: no "attendance open" banner; today's classes on Student Home show the student's mark badge (present / absent / excused / review, linking to My attendance) once taken, else *done* / *later* (or *Join* for a live online class); absent students get one notice with the appeal link. Onboarding is 2 steps (no "Link this device"); Settings has no devices card or location privacy |

## Policies (defaults; full table in `ui-screens/D…md` §10)
`auth`: allowed_domain gehu.ac.in (locked), password_min_length 8, otp_ttl_minutes 10, lockout 5/15, session_ttl_days 30, student_email_pattern `^([a-z]+)\.(\d{6,12})@gehu\.ac\.in$`, staff_email_pattern `^[a-z]+\.[a-z]+@gehu\.ac\.in$` · `meeting`: presence_check_default true, presence_answer_s 60, left_early_pct 70, short_stay_min 40, cameras_off_at_join true, reconnect_grace_s 30 · `canvas.default_mode` DRAW_ALL_EDIT_OWN · `attendance.low_warning_pct` 75 · `erp`: columns (12 default on, date+subject off), date_format YYYY-MM-DD, status_words PRESENT/ABSENT · `retention`: appeal_window_days 14, chat_messages 2y, canvas_boards 1 semester, meeting_video not recorded (locked) · `files`: max_size_mb 25, allowed_types jpg png mp4 pdf docx pptx zip · `chat.rate_limit_per_min` 30 · `notify.default_quiet_hours` 22:00–07:00.

M11: `devices.max_per_student`, the `gps` group, `retention.exact_location` and `privacy.location_on_tap_only` were removed from the policy.
