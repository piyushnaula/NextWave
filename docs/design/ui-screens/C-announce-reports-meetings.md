> **Historical document (M11).** GPS attendance (geofence, rotating code, student phone flow, projector, room presets) and device binding were removed in M11; classroom attendance is now teacher roll call or CSV import. GPS/device content below is kept for history only — see [`07-roll-call-attendance.md`](../07-roll-call-attendance.md) for the current design.

# UI screen spec — Group C: Announcements, Reports, Settings, Meetings, Canvas, Presence

Source: designer HTML export, split into `<Name>.tpl.html` / `<Name>.css` / `<Name>.logic.js`. All 12 screens were read in full (template, CSS, logic).
Screens: ComposeAnnouncement, AnnouncementStats, Reports, SectionReport, FacultySettings, StudentMeetings, Meetings, MeetingRoom, MeetingCanvas, CanvasActivity, StudentCanvas, PresenceCheck.

Conventions in this doc:
- "Verbatim" user-facing copy is in double quotes, exactly as in the mock (curly quotes and the `·` separator kept).
- Example values are mock data from the HTML or logic.js. They are not requirements.
- "Static in mock" means the control is drawn but has no handler in logic.js. Behaviour for these is inferred from context and marked *(inferred)*.
- Design-system terms (`card`, `stat`, `chip`, `badge`, `btn-p` …) are defined in Cross-screen findings → Recurring components.
- Cross-references: the system design doc is `docs/nextwave.md` (FR-n numbers) and the ADRs are in `docs/design/adr/`.

---

## 0. Cross-screen findings

### 0.1 Sidebar nav per role (left shell, 240px flexible column; collapses above content on narrow widths through flex-wrap)

Every sidebar has a logo link on top (the NextWave wave mark plus "NextWave" in mono uppercase; it links to the role's home), the nav items, and a footer pinned to the bottom with the user's name, a mono muted meta line, and a "Sign out" link (to `Main.html`). The active item uses the `nav.on` style: lime background, ink border, 4px hard shadow. Count badges are small ink pills with lime text.

**Faculty** (Dr. Meera Joshi, footer meta "faculty · CSE"; logo links to FacultyHome):
1. Home → FacultyHome
2. Take attendance → StartAttendance
3. Sessions → Sessions
4. Review — badge **3** → ReviewAttendance
5. Appeals — badge **4** → Appeals
6. My sections → SectionReport
7. Announce → ComposeAnnouncement
8. Meetings → Meetings
9. Chat → Chat (no badge on faculty screens)
10. Reports → Reports
11. Settings → FacultySettings

Active item per screen: ComposeAnnouncement and AnnouncementStats → "Announce"; SectionReport → "My sections"; Meetings → "Meetings"; FacultySettings → "Settings".

**Head** (Prof. Rakesh Bisht, Reports screen only): the same 11 items as faculty, but:
- Footer has an extra email line "rakesh.bisht@gehu.ac.in" plus "head · B.Tech CSE". Faculty footers show no email.
- "Review" and "Appeals" have **no** badges.
- "Reports" is active and has badge **42**, which is the number of students below the current limit.
- There is no head-specific item such as "Course" or "Department".

**Student** (Piyush Naula, footer meta "student · B.Tech · 2023 · B"; logo links to StudentHome):
1. Home → StudentHome
2. Chat — badge **7** → Chat
3. Announcements — badge **2** → Announcements
4. My attendance → MyAttendance
5. Meetings → StudentMeetings (active on StudentMeetings)
6. Notifications → Notifications
7. Settings → Settings

**Admin**: none of the 12 screens in this group use the admin shell.

**Full-screen (no sidebar)**: MeetingRoom, MeetingCanvas, CanvasActivity, StudentCanvas and PresenceCheck use a top header bar instead of a sidebar. On MeetingRoom, MeetingCanvas and StudentCanvas the logo links back to the meetings list. On PresenceCheck the logo is not a link. On CanvasActivity the logo is replaced by a "← Back to canvas" text link.

### 0.2 Recurring components (detail in each screen's §7)

| Component | Description | Seen on |
|---|---|---|
| `SidebarShell` | See 0.1. Props: role, items, active, counts, user {name, meta, email?} | 7 sidebar screens |
| `PageHeader` | Serif H1 at 44–48px. One word or fragment is wrapped in `.hl` (a lime highlighter band behind the text, 18%–92% height). Below it sits an italic serif subtitle at 18px in `#3f3e39`. Optional action buttons sit on the right, bottom-aligned | all sidebar screens, CanvasActivity |
| `Card` | Off-white `#fffefb`, 2px ink border, 18px radius, 4px 4px hard ink shadow | everywhere |
| `StatTile` | Lighter than Card: 1px hairline border, no shadow. Contains a mono uppercase label, a big serif tabular number, and an optional mono sub-line (green delta, muted note, or red number) | AnnouncementStats, Reports, SectionReport, CanvasActivity |
| `Label` | Mono, 11px, bold, uppercase, 0.18em tracking, muted `#6f6c62` | everywhere |
| `Badge` | Mono uppercase pill with 6px radius. Variants: `b-ok` (lime/ink), `b-bad` (coral tint, red text), `b-warn` (amber), `b-mute` (white, grey), `b-ink` (ink background, lime text). CanvasActivity adds `a-create` (lime), `a-update` (white), `a-delete` (amber), `a-rej` (coral), `a-host` (ink), `a-restore` (indigo tint) | many |
| `Chip` | Rounded 8px, faint grey fill, 13px semibold. A lime variant is used for target chips | Compose, Stats, Settings |
| `Button` | Mono bold, 12px radius, 2px ink border. `btn-p` primary (ink background, lime text, lime offset shadow). `btn-g` ghost (white). `btn-m` lime with ink shadow. `btn-d` danger (coral `#ff5b3a`, white text). `btn-sm` 28–32px high | everywhere |
| `SegmentedControl` | Ink-bordered pill group. The selected segment is ink with lime text | Compose (priority), MeetingRoom/MeetingCanvas (Video/Canvas), MeetingCanvas (mode), StudentCanvas (preview), CanvasActivity (All/Undone) |
| `TabPills` | Pill buttons. The selected tab gets lime, a border and a shadow (the same look as `nav.on`) | SectionReport, MeetingRoom side panel |
| `ListRow` | Flex row with a hairline bottom border; the last row has none | everywhere |
| `ProgressBar` | Rounded track with an ink border and a lime (or ink/red) fill | AnnouncementStats, SectionReport |
| `LiveBanner` | Card on a pale-lime `#f1fcc0` background with a "LIVE" pill (pulsing red dot), title, meta line and CTA | Meetings, StudentMeetings |
| `MeetingHeader` | Full-width bar with logo-back, title, mono meta, timer or mode chip, and Video/Canvas segmented links | MeetingRoom, MeetingCanvas, StudentCanvas, PresenceCheck |
| `VideoTile` | 16:10 ink tile with an initials avatar (rounded square) and a name at the bottom left. Speaking state: pulsing lime ring. Overflow tile: "+49 cameras off" | MeetingRoom, PresenceCheck |
| `CanvasToolbar` | Vertical floating card at the top left, 40px icon buttons. Active tool is lime. Disabled tools at 30–35% opacity | MeetingCanvas, StudentCanvas |
| `AuthorTag` | Small mono 10px label above an element, coloured by the user's colour: "Aman Rawat · arrow", "host", "Aman · locked", "you · can edit" | MeetingCanvas, StudentCanvas |
| `LiveCursor` | Arrow cursor in the user's colour with a first-name tag | MeetingCanvas |
| `RevertToast` | Bottom-centred coral-tint toast with a red mono chip ("reverted" or "undone") and a sentence | MeetingCanvas, StudentCanvas |
| `Modal` | Dimmed overlay `rgba(21,22,28,.55)`; card with 22px radius, 8px shadow, spring-in animation | PresenceCheck |
| `Toggle row (.tg)` | Label on the left, 18px checkbox on the right, hairline separator | FacultySettings |
| `InlineSuccess` | Green-tint box (`#e3f6ef`, `#0b6e53` text) | AnnouncementStats |
| `pop` animation | Newly added or removed rows flash pale lime for 0.3s | FacultySettings, CanvasActivity |

Tokens: background `#f4f2ea`; surface `#fffefb`; ink `#15161c`; lime `#ddf75b`; pale lime `#f1fcc0`; coral `#ff5b3a`; red text `#c63b20`; amber text `#8a5a00` on `#fff5dc`; green `#0b6e53`; indigo `#3d44f0` (focus ring and accents); muted `#6f6c62`.
Fonts: Inter (UI), Fraunces (display/serif), JetBrains Mono (labels and numbers), Caveat (hand-drawn canvas text).
Focus: `:focus-visible` 2px indigo outline. Dark mode: not designed.

### 0.3 Contradictions and gaps (resolve before building)

1. **The head and faculty navs are identical.** "Reports" appears in the faculty (Meera) nav, yet Reports is a course-wide head screen ("B.Tech CSE, every year and section"). Decide one of two options: (a) faculty see Reports scoped to their own sections, or (b) the item is hidden for faculty. The head nav drops the Review/Appeals counts, probably because the mock was made separately; real counts should be shown for both roles.
2. **Year checkbox semantics (Compose).** The subtitle says "Groups below a target get it too", but the "2023" checkbox (meta "all sections you teach") only toggles the faculty's own sections A and B. It does **not** target the Year unit, because that would also reach Section C, which is locked as "not your section". So for faculty, a year checkbox is a select-all shortcut over permitted children, and the stored targets are sections. A Year/Course/University target is only possible for head/admin. The "2024" year node is disabled while its child "Section C" can be selected.
3. **Revert toast copy differs from the brief.** The brief expects "Only the owner or host can change this". The mock says "…Only the owner or host can change it." Host view (MeetingCanvas): "Neha tried to move Aman’s arrow. Only the owner or host can change it." Student view (StudentCanvas): "This is Aman’s arrow. Only the owner or host can change it."
4. **What blocking does.** CanvasActivity says "A blocked person still sees the board. Their changes are undone on their screen." (server-revert model). StudentCanvas instead **disables all tools** when blocked and shows "Your new changes are undone". Recommendation: do both. Disable the tools in the UI and also revert on the server as the safety net (ADR-0002).
5. **Export timing.** MeetingCanvas shows PNG/SVG/PDF export buttons **during** the meeting. FR-39 says "after the meeting", and the API list has only `export.png`. PDF is in FR-39 but not in the background brief.
6. **"Change password" exists although auth is Google SSO** (FR-1, ADR: Google OIDC, "No passwords to store"). FacultySettings has "Change password" linking to `Signup.html`. Remove it, or relabel it "Manage Google account".
7. **The "Section" select shows for COURSE and ORG access (Meetings).** The logic shows the Section select whenever access ≠ INVITE. COURSE needs a course picker; ORG needs no unit picker.
8. **"Create meeting" goes straight into MeetingRoom** even for a future start time (default "2026-10-23T10:00"). There is no "start now vs schedule" split. Scheduled meetings should return to the list, or show a "Start" button when the time comes.
9. **"Copy link" against "A link alone never lets an outsider in."** Links are allowed, but they are authenticated deep links. Joining always goes through an access check (`/meetings/:id/join-token`).
10. **Badge slot mixes meanings (Meetings → Coming up).** The same badge position shows a canvas mode ("host only", "everyone full") on two rows and a role ("guest") on another. Use two separate fields: `myRole` and `canvasMode`.
11. **The "214 elements" number is reused.** The cleared-board state says "214 elements hidden" and CanvasActivity shows Elements 214, but only about 6 elements are drawn on the board, and the Meetings "Ended" row for a *different* meeting ("DBMS · ER diagrams") also says "canvas 214 elements". This is mock reuse; all of these must be live values.
12. **The author-view counts (3/1/1/1/0) are far below 214 elements**, and the list leaves out Rahul Negi and Kunal Joshi, who appear in the activity log. The author list must come from all element owners on the board, not from people currently present.
13. **Neha Bhatt's identity is inconsistent.** In MeetingRoom (Section A meeting) she is "Not in roster · not counted · 2023 · B · guest", yet she appears in the canvas author list and in "Who can draw" as a normal participant. That is fine (guests can draw), but the guest status should be shown on the canvas too.
14. **Host "Unmute".** MeetingRoom's Mute toggle becomes "Unmute" after muting. LiveKit (and privacy norms) do not allow force-unmuting. "Unmute" should mean "allow to speak / request unmute", which matches "Allow mic" in the hands-up list.
15. **Destructive actions have no confirmation:** "End for all", "Remove" (participant), "Clear board" (it has undo), room preset "Delete", "Sign out everywhere", the canvas mode switch, and "Warn all". See each screen's actions for what is recommended.
16. **Fixed 75% vs adjustable limit.** SectionReport hardcodes "Below 75%" and "Warn below 75%", while Reports has a 60–90% slider (default 75). There needs to be one configured threshold (course/org setting) plus a per-view override.
17. **Reports "below" list mixes two criteria.** Some rows are overall % below the limit ("Priya Saklani … 58%"). Others are a single subject below the limit while overall is fine ("Piyush Naula · 2023 · B · CN only · 71% CN"). Both criteria need defining.
18. **Inconsistent leave/back targets.** PresenceCheck "Leave" → StudentHome. StudentCanvas logo → StudentMeetings. The student room has no Video/Canvas toggle; it has a footer "Canvas" button only, and StudentCanvas has no way back to the video.
19. **No non-host participant view for faculty.** For example, Meera is a "guest" at the HOD's faculty meeting. Only host and student room views exist.
20. **Demo-only controls must not be built:** StudentCanvas "Preview" segmented control (Edit own / Host only / Blocked), and PresenceCheck "Try the demo again".
21. **Compose has many unbound fields.** In the mock the Message textarea, Show until date and attachments are static. "Post announcement" is a plain link to AnnouncementStats, with no validation, loading or error states designed.
22. **"Past classes · notes & replay"** and "Recap & replay" suggest a recording or replay feature, but there is no record button or recording indicator in MeetingRoom. Interpret "replay" as **canvas replay** (nextwave.md §19 idea 3) unless recording is explicitly scoped.

---

## 1. ComposeAnnouncement

### 1. Route + role
- Route: `/announcements/new` (faculty/head/admin). The "Announce" nav item points here.
- Roles: faculty (shown), head, admin. The same screen serves all three; which tree nodes are unlocked depends on scope (lock notes: "whole university · admin only", "course · head only").

### 2. Layout
- Shell: faculty sidebar, active "Announce", badges Review 3 / Appeals 4.
- Header: H1 "New **announcement**" (`hl` on "announcement"). Subtitle: "Pick exactly who should get it. Groups below a target get it too." Right side: ghost button "My past notices" → AnnouncementStats.
- Body: two-column flex-wrap. The left card is `flex 2 1 520px`; the right aside is `flex 1 1 320px`. They stack on narrow screens.
  - **Left card** (padding 26, vertical gap 20), in order:
    1. Label "Send to", then the **org tree picker**: a white box with an ink border containing indented nodes (22px per level), each with a checkbox, a bold name and a mono muted note.
       - "GEHU", note "whole university · admin only", locked (55% opacity, disabled)
         - "B.Tech CSE", note "course · head only", locked
           - "2023", note "all sections you teach", enabled (select-all of permitted children)
             - "Section A", note "61 · you teach", enabled
             - "Section B", note "64 · you teach", enabled
             - "Section C", note "not your section", locked
           - "2024" (disabled, no note)
             - "Section C", note "58 · you teach", enabled
       - Helper text below: "You can post only to sections you teach. The server checks this too."
    2. "Title" text input (bound).
    3. "Message" textarea, 5 rows, resizable.
    4. A 2-column auto-fit grid (min 220px): **Priority** segmented control ("Normal" | "Important") and **"Show until"** date input.
    5. **Acknowledge** checkbox row in a bordered white box: bold "Students must acknowledge", with sub-line "They tap “I have read this”. You see who has not."
    6. **Attachments**: a dashed drop zone, "Drop files here or **choose** · up to 25 MB each" ("choose" is an underlined mono button). Below it, a list of attachment chips; each chip has an ink/lime type badge ("pdf") and "quiz2-syllabus.pdf · 180 KB".
  - **Right aside** (stacked cards, gap 18):
    1. "Will reach" card: a big serif number, then "students"; below it, lime chips naming each chosen target.
    2. "Preview" card: a mini announcement card with a priority badge, an optional "must acknowledge" ink badge, the title in serif 20px, and "Dr. Meera Joshi · now".
    3. "Checks" card: a validation list (green ✓ or amber !).
    4. Full-width primary button "Post announcement", 52px high.

### 3. Data shown
- **Current user**: name "Dr. Meera Joshi" (sidebar footer and preview author line).
- **Org tree nodes** (scoped to the poster): unit id, name, type (university/course/year/section), parent, member count (61 / 64 / 58), `canPost` flag, lock reason text ("whole university · admin only", "course · head only", "not your section"), and relation note ("you teach").
- **Draft announcement**: title (example "Quiz 2 on Monday — SQL joins"), body (example "Quiz 2 covers SQL joins (inner, left, right, full) and subqueries. 20 marks, 30 minutes, in class. Bring a pen — no phones."), priority (example important), show-until date (example 2026-10-28), requiresAck (example true), and attachments [{type "pdf", filename "quiz2-syllabus.pdf", size "180 KB"}].
- **Derived values**:
  - `reach` = sum of member counts of the selected sections (A+B = 125; adding 2024 C gives 183). Real reach must be the **distinct** user count across all descendants of the targets, not a plain sum.
  - Target chips use the label format "2023 · Section A" / "2024 · Section C". With nothing selected they show "nobody yet".
  - The year checkbox is checked only when all permitted children are checked (`y23 = A && B`).
- **Checks** (static in the mock, should be computed): "You may post to every target" (green), "Push notification to all receivers" (green), "Quiet hours are skipped for “important”" (amber, shown when priority = important).

### 4. Actions
| Control | Behaviour |
|---|---|
| "My past notices" | Navigate to the poster's announcement list or stats (AnnouncementStats) |
| Section checkbox (enabled) | Toggle that target; reach and chips update live |
| Year checkbox "2023" | Toggle all *permitted* sections under it on or off (does not select locked "Section C") |
| Locked checkbox | Disabled; never selectable |
| Title input | Updates the preview title live |
| Message textarea | Body (static in mock) *(inferred: required; max length TBD)* |
| Priority "Normal" / "Important" | Set priority. The preview badge changes between "normal" (white/grey) and "important" (coral) |
| "Show until" date | Expiry date. *(inferred: must be ≥ today; default could be +7 days)* |
| "Students must acknowledge" | Toggle requiresAck. The preview shows or hides the "must acknowledge" badge |
| Drop zone / "choose" | Upload files, each up to 25 MB, through the media upload-url flow (nextwave.md §12.6). The chip shows type, name and size. *(inferred: remove "×" on chip, upload progress, blocked-type error)* |
| "Post announcement" | `POST /announcements {title, body, priority, expiresAt, requiresAck, targets[unitIds], attachmentIds[]}`. On success, go to that announcement's stats page. The server re-checks scope ("The server checks this too.") |

Validation and error copy is **not designed**. Needed: no target selected (the chip already shows "nobody yet"; disable Post), empty title, past expiry, upload too large (> 25 MB), and server scope rejection (403).

### 5. States & interactions (logic.js)
- State: `on: {A: true, B: true, C24: false}`, `imp: true`, `ack: true`, `title: 'Quiz 2 on Monday — SQL joins'`.
- Mock sizes: A 61, B 64, C24 58. Display names: "2023 · Section A", "2023 · Section B", "2024 · Section C".
- `mk()` builds each node: a locked node is forced to `on=false`, gets class `node lock`, and its toggle does nothing.
- `toggle23`: sets A and B both to `!(A && B)`.
- Priority segment style: selected = ink background with lime text; unselected = transparent.
- `prioLabel` "important" or "normal". Styles: important uses coral tint `#fff0ec` with red text; normal uses white with grey text.
- No loading, posting or error state, and no toast.

### 6. Features implied (backend)
- **Poster scope resolution API**: returns the org tree with per-node `canPost` and a lock reason (admin → GEHU; head → own course(s); faculty → only sections they teach). It must also flag "you teach" and return member counts.
- **Reach estimate endpoint**: distinct recipients for a target set (dedupe users in multiple targets, include descendants).
- **`requires_ack` flag** on announcements, plus an **acknowledgements table** (`announcement_acks(announcement_id, user_id, acked_at)`), separate from `announcement_reads`. This is missing from the nextwave.md schema.
- **Attachments** link table (`announcement_attachments(announcement_id, media_id)`), 25 MB per-file limit, and type allowlist. Missing from the schema.
- **Push notification on post**, and the **quiet-hours policy**: IMPORTANT priority bypasses each recipient's quiet hours; NORMAL is delayed until quiet hours end. This needs per-user quiet hours (see FacultySettings) and a deferred-notification queue.
- **Expiry**: hide from feeds after `expires_at`, with status live/expired (AnnouncementStats).
- **Server-side target permission check** (FR-16) and audit log entry.
- *(inferred)* Draft autosave is not designed; skip it.

### 7. Reusable components
`OrgTreePicker` (checkbox tree with locked nodes, notes, select-all-permitted parent, indentation by depth); `SegmentedControl` (priority); `FileDropZone` + `AttachmentChip` (type badge + name + size); `AnnouncementPreviewCard` (also used in the student feed); `ReachCard` (big number + target chips); `ChecksList` (✓ green / ! amber items).

---

## 2. AnnouncementStats

### 1. Route + role
- Route: `/announcements/:id/stats`. The past-notices list on the same page suggests `/announcements/mine` could be this page without a selected id.
- Roles: the poster only (faculty/head/admin). FR-18 and API note "poster only". *(inferred: admin may view any)*

### 2. Layout
- Shell: faculty sidebar, active "Announce".
- Above the header: mono muted back link "← New announcement" → ComposeAnnouncement.
- Header row: a badge/chip line ("important" `b-bad`, "must acknowledge" `b-ink`, chips "2023 · A", "2023 · B"). Then H1 "Quiz 2 on Monday — **SQL joins**" (`hl` on the last part of the title; for real data, highlight the final segment or nothing). Subtitle: "Posted today 09:20 · shows until 28 Oct". On the right: ghost "Edit" and primary "Remind 27 students".
- A row of 4 `StatTile`s (auto-fit, min 190px): Delivered, Seen, Acknowledged, Not acknowledged.
- Two cards side by side (flex-wrap, min 360px and 400px):
  - **By section** card: progress rows, two per section (seen, acknowledged). The seen bar is lime; the acknowledged bar is ink. Below them, a "Seen over time" sparkline SVG with two lines (seen = ink with grey area fill, acknowledged = olive `#9db51a`). Legend "■ seen", "■ acknowledged", and "09:20 → now" on the right.
  - **Not acknowledged yet** card: the header shows the count "27"; then a list of rows (name, mono section, status badge "not opened" `b-mute` or "seen" `b-ok`); then a footer "+ 22 more · **download list (CSV)**"; then a conditional green success box.
- Full-width card "My past notices": a table (min-width 680, scrolls horizontally) with columns Title, Sent to, Seen, Ack, Status.

### 3. Data shown
- **Announcement**: priority, requiresAck, targets (short labels "2023 · A"), title, postedAt ("today 09:20"), expiresAt ("28 Oct").
- **Stats**:
  - Delivered **125** ("push + in-app"; recipient count at post time)
  - Seen **112** "of 125", "90%" green
  - Acknowledged **98** "of 125", "78%" green
  - Not acknowledged **27**, shown in red, sub-line "13 have not opened it"
  - Derived: notAck = delivered − acked; notOpened = delivered − seen; percentages rounded.
- **By section** (per target section): "2023 · A · seen" 55 / 61 (90%), "2023 · A · acknowledged" 49 / 61 (80%), "2023 · B · seen" 57 / 64 (89%), "2023 · B · acknowledged" 49 / 64 (77%). Bar width = percent.
- **Seen over time**: cumulative seen and ack counts from post time to now. Needs `read_at` and `acked_at` timestamps. Axis label "09:20 → now".
- **Not acknowledged list**: name, section, state (not opened | seen). Sample: Kunal Joshi (2023 · B, not opened), Mohit Kandpal (B, not opened), Riya Chauhan (A, seen), Saurabh Bhandari (A, seen), Varun Adhikari (B, not opened). Footer "+ 22 more". Sort order looks like not opened first, but it is not strict in the mock *(inferred: not-opened first, then by name)*.
- **Past notices**: title, sent to ("2023 A, B" / "2023 B" / "2024 C"), seen "112 / 125", ack count or "—" when ack is not required, status `live` (lime) or `expired` (mute). Rows: "Quiz 2 on Monday — SQL joins" 112/125, 98, live; "DBMS assignment 3 uploaded" 61/64, —, live; "Lab moved to Lab 2 this week" 58/58, —, expired.

### 4. Actions
| Control | Behaviour |
|---|---|
| "← New announcement" | Navigate to compose |
| "Edit" | Edit the announcement (static). *(inferred: `PATCH /announcements/:id`; decide whether edits re-notify, whether acks reset, and keep an edit history / "edited" label)* |
| "Remind 27 students" | Push a reminder to everyone who has not acknowledged. The label changes to "Reminder sent ✓" and the green box "Reminder pushed to 27 students." appears. The label count = notAck. `POST /announcements/:id/remind` |
| "download list (CSV)" | Download the not-acknowledged list as CSV *(columns inferred: enrollment_id, name, email, section, seen_at, acked_at)* |
| "+ 22 more" | *(inferred)* expand or paginate the list |
| Past notices row | *(inferred)* opens that notice's stats |

### 5. States & interactions (logic.js)
- State: `reminded: false`.
- `remind()` sets `reminded: true`. The button label changes from "Remind 27 students" to "Reminder sent ✓" and the success box appears.
- There is no undo. The design does not disable the button after sending *(recommend: disable, and show "Reminded at HH:MM")*.
- Empty states are not designed (for example "everyone acknowledged" or a notice with no ack required, where the Ack column shows "—").

### 6. Features implied (backend)
- Per-announcement **stats endpoint** with totals, a per-target-section breakdown, a time series (bucketed seen/ack counts), and a paginated non-ack list with per-user state.
- A **delivered** metric. Decide whether it is "recipients resolved at post time" or "push actually delivered". The sub-line "push + in-app" suggests delivery tracking per channel. Recommend recipients-at-post-time to keep it simple.
- **Recipient snapshot at post time.** Otherwise the denominators drift when the roster changes. This conflicts with the "on read" fan-out in nextwave.md §12.2. Store `recipient_count` (and optionally the per-section counts) at post time.
- **Reminder push** to non-ack users. Needs rate-limiting (for example once per 6 h), a reminder log, and the quiet-hours rule (important bypasses).
- **CSV export** of the non-ack list.
- **Edit announcement** with an audit/edit history.
- **Status computation**: live / expired (and *(inferred)* scheduled).
- **Poster's own announcements list** endpoint with seen/ack aggregates.

### 7. Reusable components
`StatTile` (number + "of N" + % delta line); `SectionProgressRow` (label, "x / y", bar with variant colour); `Sparkline2Series`; `PersonStatusRow` (name, section, badge); `DataTable` (hairline rows, mono numeric cells, status badge); `InlineSuccess` box; `PriorityBadge` / `AckBadge` / target `Chip`s (shared with Compose preview and student feed).

---

## 3. Reports

### 1. Route + role
- Route: `/reports` (head: course scope). Shown here for head "Prof. Rakesh Bisht · head · B.Tech CSE".
- Roles: head (course-wide), admin (*(inferred)* org-wide). For faculty: see contradiction 0.3 #1.

### 2. Layout
- Shell: head sidebar, active "Reports" with badge 42. The footer shows the email.
- Header: H1 "Course **reports**". Subtitle "B.Tech CSE, every year and section. Only finalized sessions count." Right side: ghost "Export CSV" and primary "Notice to course" (→ ComposeAnnouncement).
- Filter bar (flex-wrap): three `select.sel` dropdowns:
  - Year: "All years", 2023, 2024, 2025
  - Section: "All sections", A, B, C
  - Subject: "All subjects", DBMS, Computer Networks, Operating Systems
  - Then a bordered inline control: label "Limit", a range slider (60–90, step 5), and the value "{limit}%".
- 5 `StatTile`s (auto-fit, min 170px).
- Full-width card "Weekly attendance · 2023 sections". The legend has Section A (ink), Section B (olive), Section C (indigo) and a "limit" dashed coral line. The SVG line chart covers 8 weeks (W1–W8), y-axis gridlines at 100% / 80% / 60%, and a dashed limit line at 75%.
- Two cards side by side:
  - **Sections** table: Section, Students, Avg, Below, Review rate.
  - **Below {limit}% · lowest first** list, with a "Warn all" small ghost button in the header. Each row has name, a mono sub-line "section · lowest: subject", a % badge, "needs N classes", and a "Message" button (→ Chat). Footer: "+ 37 more · open appeals are not counted yet".

### 3. Data shown
- **Stats**:
  - Avg attendance **81%** "▲ 3% vs last month" (green)
  - "Below {limit}%" **{below}** in red, "of 1,146 students"
  - Sessions final **318** "this month"
  - Avg time · session **51 s** "start → students marked"
  - Sent to review **4.6%** "1.2 teacher edits / session"
- **Mock below-count map** (from logic): 60→6, 65→14, 70→27, 75→42, 80→96, 85→211, 90→402.
- **Weekly series**: per section, the weekly attendance % for the last 8 weeks (mock range is roughly 74–90%).
- **Sections table**:
  - 2023·A: 61 students, 85% avg, 4 below, 3.9% review rate
  - 2023·B: 64, 82%, 7, 5.1%
  - 2023·C: 60, **77%** (amber), **11** (red bold), 6.8%
  - 2024·A: 63, 84%, 5, 4.0%
  - 2024·C: 58, 80%, 6, 4.4%
  - Colour rule *(inferred)*: avg within ~5 points of the limit shows amber; the highest "Below" count shows red.
- **Below list** (sorted lowest first):
  - Priya Saklani · 2023 · B · lowest: CN · **58%** (bad) · needs 9 classes
  - Varun Adhikari · B · lowest: DBMS · 63% · needs 7 classes
  - Nitin Rautela · C · lowest: OS · 66% · needs 6
  - Mohit Kandpal · B · lowest: CN · 72% (`b-warn`) · needs 2
  - Piyush Naula · B · "CN only" · "71% CN" (warn) · needs 3
  - Badge rule *(inferred)*: < limit − 10 → `b-bad`; otherwise `b-warn`.
- **Derived values**:
  - "needs N classes" = the smallest n with (present + n) / (held + n) ≥ limit. This is computed per subject (the lowest one).
  - "Review rate" = share of records that went to REVIEW.
  - "Avg time · session" = mean of (time the last auto-decision was made, or the time 95% were marked) − session start *(definition needs fixing)*.
  - "teacher edits / session" = number of teacher overrides per finalized session.

### 4. Actions
| Control | Behaviour |
|---|---|
| Year / Section / Subject selects | Filter every widget (static in mock). `GET /reports/course?year=&section=&subject=&limit=` |
| Limit slider | Changes the threshold. Updates the "Below N%" stat label and value, and the list header. Logic only maps the count |
| "Export CSV" | Course report export *(columns inferred: enrollment_id, name, section, subject, held, present, pct, below_limit)*. Should run as an async worker job if large |
| "Notice to course" | Opens Compose with the course pre-targeted (head may target the course) |
| "Warn all" | Bulk warning to every student below the limit *(inferred: push + in-app notification using a templated message; confirm first with "Warn 42 students?")* |
| "Message" | Open (or create) a 1:1 chat with that student → Chat |
| "+ 37 more" | *(inferred)* paginate |

### 5. States & interactions (logic.js)
- State: `limit: 75`.
- `setLimit` reads the slider value as a Number. `below = map[limit] ?? 42`.
- The template interpolates `{{ limit }}` in three places: the slider value label, the stat label "Below {limit}%", and the list header "Below {limit}% · lowest first".
- No loading or empty states are designed.

### 6. Features implied (backend)
- **Course reports aggregation** over FINAL sessions only, excluding records with open appeals ("open appeals are not counted yet").
- A **configurable threshold** (60–90%, step 5), plus a default at course/org level. This also drives the nav badge (42).
- **Month-over-month delta**; **weekly time series per section**.
- **Operational metrics**: review rate, teacher edits per session, time-to-mark per session. These need decision timestamps and audit-log counts.
- **Per-subject attendance** and "lowest subject" per student; **classes-needed calculator**.
- **Below-limit list** sorted ascending, combining overall and per-subject criteria (see 0.3 #17).
- **Bulk warn** (notification job + audit log) and **CSV export job**.
- **Subject catalogue** (DBMS, Computer Networks, Operating Systems): a `subjects` entity and subject-to-section teaching assignments are implied. The schema has only `attendance_sessions.subject` text.

### 7. Reusable components
`FilterBar` (selects + `RangeSlider` with value label); `StatTile`; `MultiLineChart` (weekly, with threshold line and legend); `DataTable`; `AtRiskStudentRow` (name, sub-line, % badge, needs-N, Message button); `SidebarShell` (head variant with email).

---

## 4. SectionReport ("My sections")

### 1. Route + role
- Route: `/sections` or `/sections/:assignmentId` (a tab per teaching assignment).
- Role: faculty (own subject only: "Your subject only."). *(inferred)* Head may use it for their own teaching load.

### 2. Layout
- Shell: faculty sidebar, active "My sections".
- Header: H1 "My **sections**". Subtitle "Your subject only. See who is slipping before the exam list comes out." Right side: ghost "Export CSV" and primary "Warn below 75%" (→ ComposeAnnouncement).
- `TabPills` (role="tablist"), one per teaching assignment: "2023 · A · DBMS", "2023 · B · DBMS", "2024 · C · DBMS Lab".
- 4 `StatTile`s: Classes held, Avg attendance, Below 75% (red), Open appeals.
- A card with the header "Last 12 classes · lowest first" and a legend (present = lime, review = amber `#fff5dc`, absent = coral, excused = white).
- **Heatmap table** (min-width 900, horizontal scroll), one row per student:
  - name with mono enrollment ID (210px column)
  - 12 square cells (22px, ink border, rounded 5px; an absent cell shows "×")
  - a progress bar (120px) plus mono % (red if < 75)
  - a "Message" small button
- Footer: "Showing 8 of {total} students · tap a square to open that class".

### 3. Data shown
- **Per assignment** (logic `secs`):
  - A: label "2023 · A · DBMS", total 61, held 27, avg "86%", below 4, appeals 1
  - B: "2023 · B · DBMS", 64, 29, "84%", 7, 2
  - C: "2024 · C · DBMS Lab", 58, 18, "81%", 6, 1
- **Students** (8 shown per section; name + enrollment ID). Example B: Priya Saklani 230111558, Varun Adhikari 230111574, Mohit Kandpal 230111541, Kunal Joshi 230111530, Rahul Negi 230111548, Isha Dobhal 230111536, Piyush Naula 230111547, Neha Bhatt 230111523. Sections A and C have similar lists of 8 names.
- **Cells**: the last 12 class statuses P/R/A/E. Tooltip "Class {n} · {present|review|absent|excused}".
- **Pct** per student for this subject (mock 58, 63, 68, 72, 76, 82, 90, 97). Under 75: red text and coral bar; otherwise ink text and lime bar.
- Sort: "lowest first" by %.

### 4. Actions
| Control | Behaviour |
|---|---|
| Tab pill | Switch assignment; reloads stats and rows |
| "Export CSV" | Export this assignment's register *(inferred: full term matrix, or per-student summary)* |
| "Warn below 75%" | Navigates to Compose. *(inferred: pre-fill targets with the section and a templated body, or better, send a direct notification to the 7 below-75 students instead of a section-wide notice; clarify)* |
| Cell square | "tap a square to open that class": open that session's detail/review (Sessions/SessionSummary for that session id) |
| "Message" | Open a 1:1 chat with the student |
| *(inferred)* load more | "Showing 8 of 64" implies pagination or "show all" |

### 5. States & interactions (logic.js)
- State: `sec: 'B'`.
- Tabs come from the keys of `secs`. The selected tab style is a lime pill with border and shadow; the others are transparent.
- Cell colours: P `#ddf75b`, R `#fff5dc`, A `#ff5b3a`, E `#fff`. Text "×" only for A.
- `pctStyle` and `bar` switch at < 75.
- No empty state (for example an assignment with 0 classes held).

### 6. Features implied (backend)
- **Teaching assignment entity** (teacher × section × subject), so the same teacher can have "DBMS" and "DBMS Lab". The schema's `unit_memberships.member_role = TEACHER` has no subject. Add `teaching_assignments(teacher_id, section_id, subject_id)`.
- **Per-assignment register endpoint**: last-N session statuses per student, % for the term, held count, avg, below-threshold count, open appeals count for this assignment.
- Session id per cell, for deep linking.
- Threshold source (the hardcoded 75: see 0.3 #16).
- CSV export (per assignment).

### 7. Reusable components
`TabPills`; `StatTile`; `AttendanceHeatmapRow` (cells + legend + tooltip); `StatusCell` (P/R/A/E variants, shared with MyAttendance and SessionSummary); `ProgressBar` with threshold colouring; `Legend`.

---

## 5. FacultySettings

### 1. Route + role
- Route: `/settings` (faculty variant; the student variant is `Settings.html`, owned by another group).
- Role: faculty (and head; the same sections apply).

### 2. Layout
- Shell: faculty sidebar, active "Settings".
- Header: H1 "Settings" (no `hl`). Subtitle "Your rooms, your defaults, your alerts. One tap next time."
- Grid: `repeat(auto-fit, minmax(380px, 1fr))`, gap 24. There are 6 cards, in this order:
  1. **Room presets**: the header has the label and a small primary button "+ Save current spot". The list rows show name (bold), mono meta, a radius chip, "Edit" and "Delete". Footer note: "A preset saves the centre point and radius, so a bad phone reading in class does not matter."
  2. **Attendance defaults**:
     - 2-column grid of selects: "Window" (2 min / 3 min / 5 min) and "Radius if no preset" (30 m / 20 m / 50 m)
     - toggle rows "Show live counts on projector" (on) and "Fill from today’s timetable" (on)
     - "Quick notes for changes" chips: "Saw student in class", "No smartphone today", "Not in class", "Medical / approved leave", "Shared phone confirmed", plus a dashed "+ add" chip button
  3. **Meeting defaults**: select "Canvas mode at start" (Everyone draws, edit own only / Host only / Everyone full); toggles "Presence check when taking attendance" (on), "Post recap to section chat" (on), "Student cameras off at join" (on).
  4. **Alerts**: toggles "New appeal from a student" (on), "Session waiting for review over 1 day" (on), "Reported message in my sections" (on), "Chat messages" (**off**). Then a 2-column grid of time inputs: "Quiet from" 21:00, "Quiet until" 07:00.
  5. **Account · from the roster**: a `dl` grid (Name "Dr. Meera Joshi"; Email "meera.joshi@gehu.ac.in"; Role "Faculty · CSE"; Teaches "DBMS 2023 A, B · DBMS Lab 2024 C"). Buttons: "Change password" (ghost, → Signup.html) and "Sign out everywhere" (danger).
  6. **Signed-in devices**: rows with device name and last-active time: "Pixel 7 · Android" "this device" (no button); "Edge · staff room PC" "3h ago" [Sign out]; "Chrome · classroom projector PC" "today 09:01" [Sign out].

### 3. Data shown
- **Room preset**: name ("Room 204 · Block C, Floor 2"), saved date and usage count ("saved 2 Sep · used 31 times"), radius ("30 m"). Other mock rows: "Lab 2 · Block C, Floor 1" (saved 9 Sep, used 12 times, 20 m) and "Seminar Hall · Main block" (saved 1 Oct, used 2 times, **60 m**). A new preset shows meta "saved just now · accuracy ±7 m". Hidden fields: centre lat/lng, accuracy at save.
- **Attendance defaults**: window minutes, fallback radius, projector live counts flag, timetable prefill flag, quick-note reason presets (list of strings, user-extensible).
- **Meeting defaults**: canvas mode, presence check default, recap-to-chat, cameras-off-at-join.
- **Alert prefs**: four booleans plus quiet hours start and end (local time).
- **Account (read-only, from roster)**: name, email, role + department, teaching assignments formatted "Subject Year Sections".
- **Sessions/devices**: device label (browser/OS or model, plus a user-given or inferred place such as "staff room PC"), last active, and is-current.

### 4. Actions
| Control | Behaviour |
|---|---|
| "+ Save current spot" | Read browser geolocation (high accuracy). Create a preset with default radius 30 m and an auto name ("New room N · current spot"), prepended to the list with the pop animation. *(inferred: prompt for a name; reject if accuracy is too poor, for example > 30 m)* `POST /me/room-presets` |
| Preset "Edit" | Static. *(inferred: rename, change radius, re-capture centre)* |
| Preset "Delete" | Removes the row immediately (logic). *(recommend: confirm or undo toast)* `DELETE /me/room-presets/:id` |
| Window / Radius selects | Save the default *(no Save button exists, so autosave on change)* |
| Toggles | Autosave each preference |
| Quick-note "+ add" | Add a custom reason chip *(inferred: inline input; remove on chip)* |
| Canvas mode select | Default for new meetings (pre-selects the radio in Meetings → New meeting) |
| Quiet from / until | Save quiet hours (they wrap past midnight) |
| "Change password" | → Signup.html (contradiction 0.3 #6) |
| "Sign out everywhere" | Revoke all refresh tokens / sessions, including the current one *(confirm)* |
| Device "Sign out" | Revoke that session |

### 5. States & interactions (logic.js)
- State: `rooms` array of 3 items with key `k`; counter `this.n = 10`.
- `add()`: k = ++n; prepends `{name: 'New room ' + (k-10) + ' · current spot', meta: 'saved just now · accuracy ±7 m', radius: '30 m'}`.
- `remove()`: filters by k, with no confirmation.
- New rows play the `pop` animation (pale-lime flash).
- No save feedback, no geolocation-denied state, and no empty preset list state *(needed: "Location permission denied", "No presets yet")*.

### 6. Features implied (backend)
- **Room presets** (per teacher, or *(consider)* shared per room): `room_presets(id, owner_id, name, center_lat, center_lng, accuracy_m, radius_m, created_at, use_count, last_used_at)`. `use_count` increments when a session starts from the preset. Radius values seen: 20, 30, 60 m. FR-21's range is 10–100 m.
- **Teacher attendance defaults**: window (2/3/5 min), fallback radius (20/30/50 m; mock default 30 m), projector live counts, timetable prefill.
- **Timetable entity** ("Fill from today’s timetable"): section × subject × room × weekday × time. This is not in the schema (nextwave.md §19 mentions it only as optional).
- **Projector mode** live counts (an attendance:update stream to a projector display session).
- **Reason/quick-note presets**: user-defined list used by the review screens' change-reason field (FR-26).
- **Meeting defaults** stored per teacher and applied at meeting creation.
- **Notification preferences** per event type: appeal created, review pending > 1 day (needs a scheduled reminder job), reported message in my sections, chat messages. Plus **quiet hours** (start/end, timezone), honoured by the push worker. Important announcements bypass them (Compose).
- **Session/device management** for all users: list refresh-token sessions with device label, last active and current flag; revoke one; revoke all. This is distinct from student device binding (FR-5).
- Account card is read-only from the roster (FR-3 / FR-7); teaching assignments are displayed.

### 7. Reusable components
`SettingsCard`; `ToggleRow`; `LabeledSelect`; `TimeRangeInputs`; `PresetRow` (name, meta, radius chip, Edit/Delete); `ChipEditor` (chips + "+ add"); `KeyValueList` (dl grid); `DeviceSessionRow`; `btn-d` danger button.

---

## 6. StudentMeetings

### 1. Route + role
- Route: `/meetings` (student variant).
- Role: student.

### 2. Layout
- Shell: student sidebar, active "Meetings". Badges: Chat 7, Announcements 2.
- Header: H1 "My **meetings**". Subtitle: "Online classes for Section B and meetings you were invited to. No link sharing needed."
- `LiveBanner` (pale lime): "LIVE" pill with pulsing dot, title "Operating Systems · Deadlocks", meta "Prof. Arjun Rawat · started 10:00 · 48 of 64 in · cameras off by default", primary "Join class" (→ PresenceCheck, i.e. into the room).
- Two cards side by side:
  - **Coming up**: rows with mono time (86px column), title, muted sub-line, and a trailing element (a badge or a button).
  - **Past classes · notes & replay**: rows with title, mono sub-line (attendance minutes and presence check), a status badge, and a "Notes" button (→ MeetingRecap).
- 3 info tiles (auto-fit, min 240px; white with hairline border), each with a bold line and a muted sub-line.

### 3. Data shown
- **Live meeting**: title, host name, started time, live participant count vs roster ("48 of 64 in"), camera policy ("cameras off by default").
- **Upcoming** (meetings the student can access: section/course/org/invite):
  - "Thu 10:00" · "DBMS doubt session" · "Dr. Meera Joshi · Section B" · badge "reminder on" (mute)
  - "Fri 14:00" · "CN lab viva prep" · "Ms. Sakshi Pant · Section B" · button "Remind me"
  - "Mon 09:00" · "PBL review · NextWave team" · "invite only · you are invited" · badge "invited" (ok)
- **Past (my attendance per meeting)**:
  - "OS · Paging" · "Mon · you were in 52 of 55 min · “I’m here” ✓" · present
  - "DBMS · Joins practice" · "Fri · you were in 31 of 55 min" · **review** (warn)
  - "OS · Scheduling" · "Wed · 55 of 55 min" · present
  - Derived: minutes in = sum of join→leave intervals capped to the meeting length; meeting length = scheduled or actual duration; presence-check answered flag.
- **Info tiles** (verbatim):
  - "Only your class can join." / "You sign in with GEHU, so your teacher sees your real name."
  - "Stay at your screen." / "Your teacher may ask “Are you here?” — tap within 60 seconds."
  - "Your drawings have your name." / "On the shared canvas you can change only your own work."

### 4. Actions
| Control | Behaviour |
|---|---|
| "Join class" | `POST /meetings/:id/join-token` (access check), then enter the student room (PresenceCheck screen shows the room plus the presence modal) |
| "Remind me" | Subscribe to a reminder for that meeting; the row then shows the "reminder on" badge. *(inferred: toggle off by tapping the badge; lead time, for example 10 min)* |
| "Notes" | → MeetingRecap for that meeting (notes, slides, canvas replay) |

### 5. States & interactions (logic.js)
- `renderVals()` returns `{}`; the whole screen is static.
- Not designed: the no-live-meeting state (hide the banner), the empty upcoming/past states, and a join error (not allowed, meeting ended).

### 6. Features implied (backend)
- **Student meetings feed**: live, upcoming and past meetings the user is allowed to join (SECTION / COURSE / ORG / INVITE resolution).
- **Live participant count** vs roster size.
- **Per-user meeting reminders** (`meeting_reminders(meeting_id, user_id)`) plus a scheduled push job.
- **Per-student meeting attendance summary**: minutes in / total, presence-check result, final status (present/review). Comes from `meeting_presence_events` and attendance records.
- **Camera-off-at-join policy** surfaced to students.
- **Meeting recap** (notes/slides) and **canvas replay**, linked from past rows.

### 7. Reusable components
`LiveBanner`; `MeetingRow` (time column, title, sub-line, trailing badge or action); `AttendanceStatusBadge` (present/review/absent); `InfoTile`; student `SidebarShell`.

---

## 7. Meetings (faculty)

### 1. Route + role
- Route: `/meetings` (faculty/head variant, with the "New meeting" form on the same page).
- Roles: faculty, head (and *(inferred)* admin). A faculty member can be "host" or "guest" in a meeting.

### 2. Layout
- Shell: faculty sidebar, active "Meetings".
- Header: H1 "Meet**ings**" (`hl` covers only "ings"; it should probably highlight the whole word or another word). Subtitle "Closed online classes. A link alone never lets an outsider in."
- `LiveBanner`: title "DBMS · Normalization (2NF → BCNF)", meta "2023 · Section A only · 54 of 61 in · started 11:00 · canvas: edit own", primary "Rejoin as host" (→ MeetingRoom).
- Two columns. The left (flex 2) holds two stacked cards; the right (flex 1, min 360) holds the form card.
  - **Coming up** card. Each row: mono time (92px), title, sub-line, a mute badge, and an action button.
    - "Thu 10:00" · "DBMS doubt session" · "2023 · B · section" · "host only" · [Copy link]
    - "Fri 16:00" · "Faculty meeting · CSE" · "B.Tech CSE · course · hosted by HOD" · "guest" · [Add to calendar]
    - "Mon 09:00" · "PBL review · NextWave team" · "invite only · 5 people" · "everyone full" · [Copy link]
  - **Ended** card:
    - "Tue 11:00" · "DBMS · ER diagrams" · "2023 · A · 55 present · canvas 214 elements" · [Recap & replay]
    - "Mon 15:00" · "DBMS Lab · SQL practice" · "2024 · C · 51 present" · [Recap & replay]
  - **New meeting** form card (H2 "New meeting", serif 26px):
    1. "Title" input, placeholder "DBMS · Transactions and ACID"
    2. "Who can join": a 2×2 grid of option buttons, each with a bold label and a muted sub-line. The selected one is lime with a shadow.
       - "One section" — "Students of that section"
       - "Whole course" — "All years of the course"
       - "Whole GEHU" — "Any verified member"
       - "Invite only" — "People you pick"
    3. Conditional field: INVITE shows "Invite people" input, placeholder "Name or @gehu.ac.in email". Every other option shows the "Section" select: "B.Tech · 2023 · Section B", "B.Tech · 2023 · Section A", "B.Tech · 2024 · Section C".
    4. 2-column grid: "Starts" (datetime-local, value 2026-10-23T10:00) and "Length" select (55 min / 90 min / 2 hours).
    5. "Canvas mode at start": 3 radio cards. The selected card is pale lime with a shadow.
       - "Host only" — "Only you draw. Others watch."
       - "Everyone draws, edit own only" + ink badge "recommended" — "Nobody can move or erase someone else’s work." (checked)
       - "Everyone full" — "Anyone edits anything. Still fully logged."
    6. Checkboxes: "Student cameras off at join" (checked), "Post recap to section chat after class" (checked).
    7. Full-width primary "Create meeting" (→ MeetingRoom).

### 3. Data shown
- **Meeting**: id, title, access (SECTION/COURSE/ORG/INVITE), unit (section/course) label, host (me or another, for example "hosted by HOD"), my role (host / guest), invite count ("5 people"), starts_at, length, status (scheduled/live/ended), canvas mode, live count vs roster ("54 of 61 in"), started time.
- **Ended**: present count ("55 present"), canvas element count ("canvas 214 elements").
- **Form option lists**: the sections I teach (labels "B.Tech · 2023 · Section B"); lengths 55 / 90 / 120 min; canvas modes; default values come from FacultySettings → Meeting defaults.

### 4. Actions
| Control | Behaviour |
|---|---|
| "Rejoin as host" | Get a host join token and open MeetingRoom |
| "Copy link" | Copy the authenticated deep link `/meetings/:id` to the clipboard *(inferred: "Link copied" toast; the link still requires GEHU login and an access check)* |
| "Add to calendar" | Download an .ics file (or a Google Calendar link) for the meeting |
| "Recap & replay" | → MeetingRecap |
| Access option buttons | Select access mode; INVITE swaps the Section select for the Invite input |
| "Invite people" input | Typeahead user search by name or @gehu.ac.in email; restricted to verified members *(inferred: chip list of selected people)* |
| "Section" select | Target section (only sections I teach). For COURSE/ORG it should change (0.3 #7) |
| Starts / Length | Schedule *(inferred validation: start ≥ now − 5 min; "start now" option missing)* |
| Canvas mode radios | Initial board mode |
| Checkboxes | Per-meeting cameras-off and recap-to-chat flags |
| "Create meeting" | `POST /meetings {title, access, unitId \| inviteeIds[], startsAt, durationMin, canvasMode, camerasOffAtJoin, postRecapToChat}`, then (mock) open the room. See 0.3 #8 |

Error copy is not designed. Needed: missing title, no invitees for INVITE, no permission for the section (403), start in the past.

### 5. States & interactions (logic.js)
- State: `access: 'SECTION'`.
- `opts` = 4 tuples [key, label, sub]. `isInvite` / `notInvite` toggle the two conditional fields.
- Option style: selected = lime background with a 3px shadow; others white.
- The canvas-mode radios are native and not bound to state.

### 6. Features implied (backend)
- **Meeting fields beyond the schema**: `duration_min` / `ends_at` (Length), `cameras_off_at_join`, `post_recap_to_chat`, invitee list (exists as `meeting_invites`), host vs **guest/participant roles** for faculty attending others' meetings, **course-level and org-level meetings** created by HOD.
- **Access check for COURSE** = all years and sections of the course; **ORG** = any verified member.
- **Live count** (`54 of 61 in`) from LiveKit presence vs roster size.
- **ICS calendar export**.
- **Recap post to section chat** after the meeting ends (system message into the section conversation, with notes/slides/attendance link). This is a cross-module integration (Meeting → Chat).
- **Ended meeting summary**: present count and canvas element count.
- **User search for invites** (scoped to verified GEHU users).
- **Recurrence**: not shown anywhere; out of scope unless requested.
- Defaults come from teacher settings.

### 7. Reusable components
`LiveBanner`; `MeetingRow` (shared with StudentMeetings); `OptionCardGrid` (single-select cards with label + sub); `RadioCard` (with "recommended" badge); `UserPickerInput`; `CanvasModeSelector` (also in Settings select and the MeetingCanvas segmented control, using different labels; see §8.5).

---

## 8. MeetingRoom (host video view)

### 1. Route + role
- Route: `/meetings/:id/room` (Video tab). `/meetings/:id/canvas` is the Canvas tab.
- Role: the host (faculty). The student room is the base layer of PresenceCheck (§12).

### 2. Layout (full screen, fixed height ~860px in the mock; 100vh in the real app)
- **Header bar**:
  - logo (→ Meetings)
  - title "DBMS · Normalization (2NF → BCNF)" with mono meta "2023 · Section A only · you are host"
  - timer pill with pulsing red dot showing elapsed time "m:ss" (starts at 20:34 in the mock)
  - right-aligned segmented links "Video" (active) | "Canvas" (→ MeetingCanvas)
- **Main** (flex row):
  - **Stage** (flex 1, padding 16):
    - A large card shows the shared screen. Top-left ink tag: "Dr. Meera Joshi is sharing screen". The mock content is a slide: label "Slide 7 of 18", H2 "Third normal form", paragraph "A table is in 3NF when it is in 2NF and no non-key column depends on another non-key column.", and a dashed mono box "Student(roll, name, dept_id, dept_name)" with dept_name highlighted.
    - Below it, a **tile strip** of 6 equal columns:
      - "You · host": MJ avatar in lime, speaking ring
      - "Aman Rawat" (AR)
      - "Riya Chauhan" (RC)
      - "Saurabh B." (SB)
      - "Kriti Tiwari" (KT)
      - an overflow tile (dark `#3f3e39`): "+49" in lime mono, label "cameras off"
  - **Right side panel** (320px, left border):
    - Tab buttons "People · 54" and "Chat · 12".
    - **People tab**:
      - Info note box: "Everyone here signed in with GEHU. Names come from the roster, not the screen."
      - Label "Hands up · 1": row "Riya Chauhan ✋" with [Allow mic]
      - Label "In the class": list rows, each with name, mono meta (join time), [Mute]/[Unmute] and [Remove]
      - Label "Not in roster · not counted": row "Neha Bhatt" with meta "2023 · B · guest" and a "guest" badge
    - **Chat tab**: messages (bold sender, mono time, text), then a bottom input with placeholder "Message everyone".
- **Footer control bar** (centred, wraps):
  - [Mic on]
  - [Camera on]
  - [Share screen]
  - [Open canvas] (→ MeetingCanvas)
  - [Mute all]
  - [Take attendance] (lime `btn-m`, → MeetingTakeAttendance)
  - [End for all] (danger, → MeetingRecap)

### 3. Data shown
- **Meeting**: title, access scope label ("2023 · Section A only"), my role ("you are host"), elapsed time since start.
- **Screen share**: who is sharing ("{name} is sharing screen") and the video track.
- **Participants**:
  - initials, display name from the roster (shortened as "Saurabh B." on tiles), camera on/off, speaking indicator
  - total in room (54), overflow count of cameras-off participants (+49)
  - per person: join time ("joined 11:01"), reconnect flag ("joined 11:09 · reconnected"), muted-by-host flag ("muted by you · "), in-roster vs guest (guest shows section "2023 · B")
- **Hands raised**: list and count ("Hands up · 1").
- **Chat**: count (12, total or unread), messages with sender, time and text. Mock: Aman Rawat 11:12 "Is BCNF always lossless?"; Kriti Tiwari 11:13 "Can you share the slides after class?"; You 11:13 "Yes — they go out with the recap."
- **Local media state**: mic, camera.

### 4. Actions
| Control | Behaviour |
|---|---|
| Logo | Back to Meetings. The meeting continues *(inferred: host leaves without ending)* |
| "Video" / "Canvas" | Switch views (the same LiveKit connection stays alive; audio continues on the canvas view) |
| "People · 54" / "Chat · 12" | Switch side-panel tab |
| "Allow mic" | Grant a raised-hand student publish permission (LiveKit `updateParticipant` canPublish audio) and lower the hand |
| "Mute" / "Unmute" | Host mutes that participant's mic (LiveKit mute track). The meta gets the "muted by you · " prefix. For "Unmute" see 0.3 #14 |
| "Remove" | Remove participant (LiveKit removeParticipant + revoke rejoin for this meeting) *(recommend: confirm "Remove Aman Rawat from the class?" and audit log)* |
| Chat input | Send to everyone (Enter). In-meeting chat (LiveKit data channel or our socket; persist for recap) |
| "Mic on/off", "Camera on/off" | Toggle local tracks. The label shows the current state; the "off" style is ink background with lime text |
| "Share screen" | Start or stop screen share |
| "Open canvas" | → canvas view |
| "Mute all" | Mute all non-host participants *(inferred: optionally also revoke unmute permission until a hand is allowed)* |
| "Take attendance" | → MeetingTakeAttendance (snapshot + optional presence check, FR-40–42) |
| "End for all" | End the LiveKit room for everyone, set the meeting to ENDED, finalize the canvas snapshot, trigger the recap job, → MeetingRecap. *(recommend: confirm dialog)* |

### 5. States & interactions (logic.js)
- State: `tab: 'people'`, `mic: true`, `cam: true`, `sec: 1234`, `muted: {}`, `removed: {}`, and a `list` of 6 participants:
  - Aman Rawat "joined 11:01"
  - Riya Chauhan "joined 11:00"
  - Saurabh Bhandari "joined 11:02"
  - Kriti Tiwari "joined 11:00"
  - Nitin Rautela "joined 11:09 · reconnected"
  - Pooja Negi "joined 11:03"
- Timer: `setInterval` +1 s, formatted `m:ss`. (Real app: compute from server `started_at`, not a local counter.)
- `mute(name)` toggles `muted[name]`: label "Mute" ↔ "Unmute"; meta prefix "muted by you · ".
- `remove(name)` hides the row immediately (no confirm, no undo).
- Mic/cam labels: "Mic on"/"Mic off", "Camera on"/"Camera off".
- Not designed: connecting/reconnecting banner, permission-denied for camera/mic, a "you were removed" screen for the removed user, an empty chat state, host-left handling.

### 6. Features implied (backend)
- **LiveKit token** with the host role (roomAdmin), and student tokens with **canPublish audio = false by default** if "Allow mic" is a permission grant (hand-raise flow). Also video off at join (cameras-off-at-join setting).
- **Hand raise** (participant metadata or a socket event), plus **host "Allow mic"** permission update.
- **Host moderation**: mute participant, mute all, remove participant (with **rejoin ban** for that meeting), all audit logged (FR-32).
- **Roster vs guest classification** in the live people list ("Not in roster · not counted"). Matches the decision rule "Not in roster but joined → shown separately, not counted".
- **Reconnect detection** ("reconnected"), from LiveKit webhooks / presence events.
- **In-meeting chat persistence** (needed for the recap and the "Chat · 12" count).
- **Screen-share indicator** with the sharer's name.
- **End meeting for all**: ends the room, closes the board, snapshots and exports the canvas, generates the recap, and posts it to the section chat if enabled.
- **Elapsed timer** from the server start time.
- **Slides sharing** with the recap ("they go out with the recap"). The recap needs file attachments (slides) uploaded by the host.

### 7. Reusable components
`MeetingHeader` (title, meta, timer pill, Video/Canvas switch); `ScreenShareStage` (with sharer tag); `VideoTile` (avatar, name, speaking ring, overflow variant); `SidePanelTabs`; `ParticipantRow` (name, meta, actions); `HandRaiseRow`; `GuestRow`; `InfoNote`; `ChatMessage` + `ChatInput`; `ControlBar` with toggle buttons (state-label pattern), `btn-m` and `btn-d`.

---

## 9. MeetingCanvas (host canvas view)

### 1. Route + role
- Route: `/meetings/:id/canvas`.
- Role: host. Non-host participants get StudentCanvas.

### 2. Layout (full screen, ~900px in the mock)
- **Header**:
  - logo (→ Meetings)
  - title "DBMS · Normalization", with mono meta "shared canvas · seq 1,284 · synced"
  - a **mode segmented control** (role="radiogroup", label "Canvas mode"): "Host only" | "Edit own" | "Everyone full"
  - right side: "Video" | "Canvas" (active) links
- **Canvas area** (flex 1): surface `#fffefb` with a dotted grid (22px radial dots).
  - **Floating toolbar** (top-left `Card`, vertical, role="toolbar" "Drawing tools"), 40px buttons in this order:
    - Select
    - **Pen** (active)
    - Rectangle
    - Ellipse
    - Arrow
    - Line
    - Text
    - Eraser
    - Image (disabled, aria "Image (later)")
    - a divider
    - Undo
    - Redo
  - **Elements** (mock; Excalidraw renders the real ones). Hand-drawn Caveat text:
    - e1 host: rectangle "Student" with "roll (PK) / name / dept_id → dept_name"
    - e2 host: lime-tinted rectangle "Department" with "dept_id (PK) / dept_name"
    - e3 aman: indigo curved arrow
    - e4 host: red rotated text "transitive dependency!"
    - e5 saurabh: green freehand squiggle
    - e6 riya: amber sticky note "Q: is BCNF always lossless?"
  - **Selection**: dashed indigo outline around the selected element, with the author tag "Aman Rawat · arrow" in the user's colour above it.
  - **Live cursors**: "Saurabh" (green `#0f9d77`) and "Riya" (amber `#e39b0b`), animated drift.
  - **Revert toast** (bottom centre): chip "reverted" and "Neha tried to move Aman’s arrow. Only the owner or host can change it."
  - **Cleared state** (replaces the elements): hand-drawn "Board cleared by you", muted "214 elements hidden · a snapshot was saved", lime button "Undo clear".
- **Right panel** (300px), three sections:
  1. **"Who made this?"** (grey box): key/value grid
     - Element "arrow · v14"
     - Owner "Aman Rawat"
     - Last change "Aman · 11:21:07"
     - Blocked tries "1 (Neha)" (red)
  2. **"Author view"** with a "show all" underlined link. A list of buttons, each with a colour swatch, name and element count:
     - You (host) 3, ink
     - Aman Rawat 1, indigo `#3d44f0`
     - Saurabh Bhandari 1, green
     - Riya Chauhan 1, amber
     - Neha Bhatt 0, violet `#8a4dff`
     - Help text: "Tap a name to see only their drawings."
  3. **"Host controls"**:
     - [Activity · erased · blocked] (→ CanvasActivity)
     - [Stop Neha from drawing]
     - [Clear board] (danger)
     - a 3-column row [PNG] [SVG] [PDF]

### 3. Data shown
- **Board**: id, title, current seq ("seq 1,284"), sync state ("synced"; implied other states: syncing/offline/reconnecting), mode, element count (214, used in the clear message), snapshot existence.
- **Elements**: id, type, version ("v14"), owner, last editor, last change time (to the second), blocked-tries count with the actor name(s), owner colour.
- **Participants**: name, assigned colour, cursor position, element count per author.
- **Revert events** (host notification): actor, target element owner + type, action ("tried to move").

### 4. Actions
| Control | Behaviour |
|---|---|
| Mode segment | Host sets mode HOST_ONLY / DRAW_ALL_EDIT_OWN / ALL_FULL → socket `canvas:mode {mode}`. Broadcast to all; logged as MODE_CHANGE. Applies immediately, no confirm |
| Tools | Excalidraw tool selection (local). Image is disabled in Phase 1 (nextwave.md §12.5) |
| Undo / Redo | Excalidraw local history; resulting changes go through the normal `canvas:update` permission path |
| Select element | Fills "Who made this?" from server records (owner, last editor, version, blocked tries) |
| Author name | Focus mode: dims every other author's elements to 15% opacity and grayscale; tap again or "show all" to clear. Client-side filter |
| "Activity · erased · blocked" | → CanvasActivity |
| "Stop Neha from drawing" | Contextual block of the user from the latest blocked try or the selected element → `canvas:block {userId}`; logged as BLOCK_USER |
| "Clear board" | Host-only → `canvas:clear`. The server snapshots, soft-deletes all elements and logs CLEAR. The UI shows the cleared state. *(no confirm, because undo exists)* |
| "Undo clear" | `canvas:undo_clear`: restore from the snapshot, logged as UNDO_CLEAR |
| PNG / SVG / PDF | Export the current board (Excalidraw `exportToBlob`/`exportToSvg` client-side, or a server export for PDF) |

### 5. States & interactions (logic.js)
- State: `mode: 'OWN'`, `focus: null`, `cleared: false`.
- Mode labels in the segmented control: "Host only", "Edit own", "Everyone full" (keys HOST/OWN/ALL). Note these differ from the Meetings form labels ("Everyone draws, edit own only").
- `authors` is a static list with counts and colours. `pos` maps e1..e6 to their owners.
- Focus: if `focus` is set and differs from the element's owner, append `opacity:.15; filter:grayscale(1)`. The transition is 0.2s.
- `clear()` sets `cleared: true`: hides the board and shows the cleared panel. `undoClear()` reverses it.
- Picking the selected author again toggles focus off. "show all" sets focus null.
- The revert toast is always visible in the mock (a real toast needs auto-dismiss, for example after 4 s, and stacking).
- Not designed: offline/reconnecting header state, mode-change confirmation, block confirmation, export progress.

### 6. Features implied (backend)
- **Server-authoritative sync** (ADR-0002): seq counter shown in the UI; sync status from ack latency and the socket connection.
- **Element metadata API**: owner, last editor, version, last change time and **blocked-tries count per element with actor names**. The count is not in the schema; derive it from `canvas_changes` REJECTED rows with an element_id.
- **Host revert notifications**: a server→host event such as `canvas:rejected {actorId, elementId, ownerId, reason, action}`. The socket list in nextwave.md only sends revert to the sender, so add a host-directed event (FR-39a "shown in the host's activity list").
- **Per-user colour assignment**, stable per board.
- **Live cursors** (`canvas:pointer`).
- **Author counts** per board (live elements per owner, excluding deleted).
- **Block / unblock user**: block exists; add an **unblock** event/endpoint (`canvas:unblock`), needed by CanvasActivity "Allow".
- **Clear with snapshot + Undo clear** (snapshot to object storage).
- **Export PNG / SVG / PDF**, available during the meeting as well as after (0.3 #5). PDF needs server-side rendering or client jsPDF.
- **Mode change** broadcast and logging; the default comes from meeting settings.
- **Rate limit** per user (nextwave.md: 20 updates/s).

### 7. Reusable components
`MeetingHeader` (with mode segmented control + sync meta); `CanvasToolbar` (full host tool set); `AuthorTag`; `SelectionOutline`; `LiveCursor`; `RevertToast` (variant "reverted"); `ElementInfoPanel` ("Who made this?"); `AuthorFilterList` (swatch, name, count, selected state); `HostControls`; `ExportButtons`; `ClearedBoardState`.

---

## 10. CanvasActivity

### 1. Route + role
- Route: `/meetings/:id/canvas/activity`.
- Role: host only (badge "host only page"). Server must enforce this: `GET /meetings/:id/canvas/activity` host only.

### 2. Layout
- **Header bar**: "← Back to canvas" (→ MeetingCanvas), a vertical divider, bold "DBMS · Normalization · canvas", and a right-aligned ink badge "host only page".
- Main (max 1280, padding 28/24):
  - H1 "Every stroke has an **owner.**". Subtitle "See who did what, bring back erased work, and stop anyone from drawing."
  - 5 `StatTile`s: Changes **1,284**; Elements **214**; Erased **{nErased}** (3); Undone by rules **7** (red); Blocked users **{nBlocked}** (1).
  - Two columns:
    - **Activity · newest first** card (flex 2). Header segmented control "All" (active) | "Undone only". Each row: mono time (64px), type badge, sentence, mono seq "#n".
    - Right column (flex 1, min 340), two cards:
      - **Erased items**: header has [Restore all] (lime small). Rows show what + meta + [Restore]. Empty-state copy appears when the list is empty.
      - **Who can draw**: rows show name, state badge, toggle button. Footer note.

### 3. Data shown
- **Stats**: total changes (= last seq), live elements, erased count, rejected count ("Undone by rules"), blocked users count.
- **Activity rows** (verbatim mock):
  - 11:24:02 · `undone` · "Neha Bhatt tried to move **Aman’s arrow** — no permission" · #1284
  - 11:23:40 · `create` · "Riya Chauhan added a note “Q: is BCNF always lossless?”" · #1281
  - 11:22:15 · `erase` · "Rahul Negi erased **12 of his own** strokes" · #1260
  - 11:21:07 · `update` · "Aman Rawat moved his arrow (v13 → v14)" · #1244
  - 11:19:30 · `undone` · "Two people moved the box at once — Saurabh’s change came second (stale)" · #1201
  - 11:18:02 · `block` · "You stopped **Kunal Joshi** from drawing" · #1188
  - 11:12:44 · `restore` · "You restored 3 elements by Aman Rawat" · #1102
  - 11:05:00 · `mode` · "You set mode to **Everyone draws, edit own only**" · #1
- **Badge-to-action map**: undone = REJECTED (reasons NO_PERMISSION, STALE, BLOCKED, …); create = CREATE; erase = DELETE; update = UPDATE; block = BLOCK_USER; restore = RESTORE; mode = MODE_CHANGE. Also expected: CLEAR, UNDO_CLEAR, unblock.
- **Erased items**: description ("12 freehand strokes", "Rectangle “Course”", "Text “2NF?”"), owner, eraser, time. Meta format "by Rahul Negi · erased by Rahul · 11:22" / "by you · erased by you · 11:15" / "by Aman Rawat · erased by Aman · 11:09".
- **Who can draw**: participants (Aman Rawat, Neha Bhatt, Kunal Joshi, Riya Chauhan, Saurabh Bhandari), with state "can draw" (lime) or "blocked" (coral).

### 4. Actions
| Control | Behaviour |
|---|---|
| "← Back to canvas" | → MeetingCanvas |
| "All" / "Undone only" | Filter the log to REJECTED only (static in mock) |
| "Restore" | `canvas:restore {elementIds}` for that group; the row is removed; logged as RESTORE |
| "Restore all" | Restore every erased element (one batch) |
| "Block" / "Allow" | `canvas:block` / `canvas:unblock {userId}`; the badge toggles; logged |
| *(inferred)* row click | Focus the element on the canvas; pagination / infinite scroll for long logs |

### 5. States & interactions (logic.js)
- State: `erased` (3 items with k, what, meta) and `blocked: {'Kunal Joshi': true}`.
- `nErased` = erased.length; `noErased` = length 0 → shows "Nothing erased. Erased items are only hidden, never deleted."
- `restore(k)` filters the item out; `restoreAll` empties the list.
- `people` is a static list of 5 names. Blocked state shows badge "blocked" and action "Allow"; otherwise "can draw" and "Block".
- Footer copy: "A blocked person still sees the board. Their changes are undone on their screen."
- Rows animate in with `pop`.

### 6. Features implied (backend)
- **Activity endpoint** from `canvas_changes`, with:
  - **human-readable rendering** (actor, verb, target owner + element type/label, version transition "v13 → v14", reason)
  - **aggregation** of bursts ("erased 12 of his own strokes" means multiple DELETE rows grouped per actor/time window)
  - **filter by action** (REJECTED)
  - cursor pagination by seq
- Log REJECTED changes **including STALE conflicts**, with both actors ("Two people moved the box at once — Saurabh’s change came second").
- **Erased items list**: deleted elements grouped by delete batch, with owner, deleter, time and a text/label preview of the element (for example the rectangle label "Course", text "2NF?"). **Restore one group / restore all** (nextwave.md also mentions "all by one person"; not in the UI).
- **Unblock** (missing from the socket list), and a blocked-users list.
- **Counts** for the stats row (changes = seq, live elements, erased, rejected, blocked).
- Host-only authorization on the endpoint and the socket events.

### 7. Reusable components
`ActivityLogRow` (time, action badge with `a-*` variants, rich sentence, seq); `SegmentedControl` (small); `ErasedItemRow` (+ Restore); `PermissionRow` (name, state badge, toggle button); `StatTile`; `EmptyState` text.

---

## 11. StudentCanvas

### 1. Route + role
- Route: `/meetings/:id/canvas` (non-host participant variant).
- Roles: student (and any non-host participant, including faculty guests).

### 2. Layout (full screen, ~900px)
- **Header**:
  - logo (→ StudentMeetings)
  - title "OS · Deadlocks · shared canvas", with mono meta "host: Prof. Arjun Rawat · you: Piyush Naula"
  - lime mode chip "mode: {modeLabel}"
  - right-aligned label "Preview" plus a segmented control "Edit own" | "Host only" | "Blocked". This is **demo-only**; real state comes from the server.
- **Conditional banner** under the header (full width, 2px bottom border):
  - Host-only state (indigo tint): "View only — the host has the pen right now."
  - Blocked state (coral tint): "The host stopped you from drawing. You can still watch."
- **Canvas area** (dotted grid):
  - **Toolbar**, a reduced set: Select, Pen (active), Rectangle, Arrow, Text, Eraser (aria "Eraser (own only)"). Every tool is `disabled` when the user cannot draw. There is **no** Ellipse, Line, Image, Undo or Redo.
  - **Elements with author tags**:
    - Host rectangle "Deadlock needs 4 things" / "mutual exclusion · hold & wait / no pre-emption · circular wait", tag "host" (ink/lime)
    - Aman's indigo arrow, a clickable `lockbtn`, tag "Aman · locked"
    - Host box "Resource graph", tag "host"
    - **My element**: dashed green box "P1 → R1 → P2 → R2 → P1 = cycle!", tag "you · can edit" (green)
    - Riya's sticky note "How to break circular wait?", tag "Riya · locked" (amber)
  - **"You can" card** (top-right, 240px): a bulleted list of rules for the current state.
  - **Toast** (conditional, bottom centre): chip "undone" plus text.

### 3. Data shown
- Meeting/board title, host name, my name, current mode, my blocked state.
- Elements with owner and, relative to me, an editability flag ("locked" vs "can edit"). Tag text: "{FirstName} · locked", "host", "you · can edit".
- **Rules per state** (verbatim):
  - own: "Draw shapes, arrows, text" / "Move or erase only your own work" / "See who made every element"
  - host: "Watch the board live" / "Draw nothing for now — host only" / "Ask in chat or raise your hand"
  - blocked: "Watch the board live" / "Your new changes are undone" / "Talk to the host in chat"
- Mode label: "host only" or "everyone draws, edit own". In the Blocked preview the label still shows "everyone draws, edit own", because blocking is independent of mode.

### 4. Actions
| Control | Behaviour |
|---|---|
| Logo | → StudentMeetings (leaves the meeting? see 0.3 #18) |
| Tools | Draw (DRAW_ALL_EDIT_OWN / ALL_FULL, not blocked); disabled otherwise |
| Click/drag another user's element | Locally attempted change → server revert. Shows the toast and the element shakes for 0.35 s. Toast text: own mode "This is Aman’s arrow. Only the owner or host can change it."; host-only or blocked "You cannot change the board right now." |
| Edit/erase my element | Allowed; normal `canvas:update` |
| "Preview" segmented | Demo only; do not build |

### 5. States & interactions (logic.js)
- State: `view: 'own'`, `toast: false`, `shake: false`.
- `defs` = own "Edit own", host "Host only", blocked "Blocked". Selecting one resets the toast.
- `banner` is shown when view ≠ own. The banner style is indigo for host and coral for blocked.
- `noDraw` = view ≠ own, which disables all tools.
- `showMine` is always true (my element stays visible).
- `tryOther()` sets toast + shake, then clears shake after 400 ms via setTimeout. The toast stays until the view changes (real app: auto-dismiss).
- Not designed: the ALL_FULL state (all tags would be editable; "You can" copy is missing), reconnect/offline, the moment the mode changes (*(inferred)* a toast such as "Host changed mode to …").

### 6. Features implied (backend)
- **Server pushes mode and block state** to each client (`canvas:mode`, `canvas:blocked {userId}`, plus an unblocked event), so the UI can set `viewModeEnabled` and disable tools.
- **Revert with reason** to the sender (`canvas:revert {elements, reason}`). Map each reason to toast copy: NO_PERMISSION → "This is {Owner}’s {type}. Only the owner or host can change it."; BLOCKED/NO_DRAW_PERMISSION → "You cannot change the board right now."; STALE → *(copy not designed)*.
- **Owner first-name and type** available client-side for tags (element `customData.authorId` resolved to a name via the participant list).
- Per-user editability computed client-side from mode + ownership + blocked state; the server re-checks.

### 7. Reusable components
`MeetingHeader` (student variant with mode chip); `StateBanner` (info/danger); `CanvasToolbar` (reduced set, disabled state); `AuthorTag` (locked / can edit / host variants); `PermissionRulesCard` ("You can"); `RevertToast` (variant "undone"); shake animation on blocked interaction.

---

## 12. PresenceCheck (student room + presence modal)

### 1. Route + role
- Route: the overlay inside the student room `/meetings/:id/room`. It is triggered by socket `meeting:presence_check {meetingId, until}`.
- Role: student (participants in the attendance roster).

### 2. Layout
- **Base layer, the student room** (full screen, ~860px):
  - Header: logo (no link), title "Operating Systems · Deadlocks", meta "Prof. Arjun Rawat · 2023 · Section B · you joined 10:01", and a right-aligned mono chip "canvas: edit own".
  - Body grid `3fr 1fr`:
    - Left: a shared-screen panel with label "Shared screen" and serif "Banker’s algorithm".
    - Right: 3 stacked tiles with avatars AR, NB, and **PN** (self, lime).
  - Footer buttons (all plain): "Mic off", "Camera off", "Raise hand", "Canvas" (→ StudentCanvas), "Leave" (→ StudentHome).
- **Overlay**: dimmed full-screen layer containing a `Modal` (max 440px, centred, role="dialog", aria-modal, labelled by `pc-title`). It has three states:
  1. **Waiting**:
     - label "Presence check · from your teacher"
     - H2 "Are you **here?**" (`hl` on "here?")
     - a circular countdown ring (132px; track grey, progress ink, stroke-dashoffset animated 1 s linear) with the number of seconds in the centre and label "seconds"
     - a big lime button "I’m here" (58px high, 18px text, gentle bob animation)
     - muted note "Being in the call is not enough — this shows you are at your screen. If you miss it, your teacher decides."
  2. **Done**: a lime check tile (84px) with heading "Thanks, Piyush." (uses the first name), text "Answered in {took} s. Back to class.", and button "Close".
  3. **Missed**: heading "Time is up.", text "You are marked “needs review”. Your teacher will decide, or you can appeal later.", and button "Try the demo again" (demo only; the real app shows "Close").

### 3. Data shown
- Meeting title, host, section, my join time, canvas mode chip.
- Participants' tiles (initials).
- Presence check: deadline (60 s window), remaining seconds, my response latency ("Answered in {took} s").
- My first name (from the roster).

### 4. Actions
| Control | Behaviour |
|---|---|
| "I’m here" | Emit `meeting:presence_ok {meetingId}`. The server records CHECK_OK with a timestamp and validates it is before `until`. Then show the Done state |
| "Close" | Dismiss the modal |
| Timeout (0 s) | Show the Missed state. The server marks REVIEW (NO_RESPONSE) when it computes attendance |
| "Mic off" / "Camera off" | Local track toggles (labels show the current state) |
| "Raise hand" | Raise or lower hand (shows in the host "Hands up" list) |
| "Canvas" | → StudentCanvas |
| "Leave" | Leave the room → StudentHome (records LEAVE through the LiveKit webhook) |

### 5. States & interactions (logic.js)
- State: `s: 60` (seconds left), `state: 'wait' | 'done' | 'missed'`.
- `setInterval` every 1 s, only while waiting: if `s <= 1` → `{s: 0, state: 'missed'}`, else `s - 1`.
- `took = 60 - s`. `offset = 351.9 * (1 - s/60)` (ring circumference 2π·56 ≈ 351.9).
- `here()` sets state done. `reset()` returns to `{s: 60, wait}` (demo).
- Real app: compute remaining time from the server's `until` (clock-skew safe). The modal must not be dismissible by Escape or by clicking outside while waiting *(inferred)*. Play a sound or vibrate if the tab is hidden *(inferred)*. Stop the timer on unmount.

### 6. Features implied (backend)
- **Presence-check broadcast** to all student participants, with a server deadline (`until` = now + 60 s; *(inferred)* window configurable, default 60).
- **Response recording** with latency (`meeting_presence_events` CHECK_OK + at; latency = at − check start). "Answered in N s" is client-side, but storing latency enables analytics.
- **Late responses rejected** after the deadline.
- **Missed → REVIEW (NO_RESPONSE)** feeds MeetingTakeAttendance and the appeal flow ("you can appeal later").
- Presence-check default comes from teacher settings ("Presence check when taking attendance").
- **Hand raise** state per participant.
- Student join time displayed ("you joined 10:01"), from presence events.

### 7. Reusable components
`Modal` (spring-in, blocking); `CountdownRing` (svg, seconds label); `SuccessTick` tile; `MeetingHeader` (student variant with canvas-mode chip); `VideoTile` (self highlighted in lime); `ControlBar` (student variant: mic, camera, raise hand, canvas, leave).

---

## 13. Consolidated backend scope implied by this group (checklist)

Announcements
- [ ] Poster scope tree with `canPost` and lock reasons; reach estimate (distinct, descendants)
- [ ] `requires_ack` + acknowledgements table; attachments link table (25 MB/file); expiry status live/expired
- [ ] Recipient snapshot at post time (denominators); per-section breakdown; seen/ack time series
- [ ] Remind non-acknowledgers (rate-limited, logged); non-ack CSV; edit with history; "my notices" list
- [ ] Push on post; quiet-hours deferral, with IMPORTANT bypassing quiet hours

Reports
- [ ] Course report (FINAL sessions only, open appeals excluded); filters year/section/subject; configurable limit 60–90 step 5
- [ ] Month-over-month delta, weekly per-section series, review rate, edits/session, time-to-mark
- [ ] Below-limit list (overall + per-subject), classes-needed, bulk warn, CSV export job, nav badge count
- [ ] Teaching assignments (teacher × section × subject) and subject catalogue; per-assignment register (last-N cells, session deep links)

Settings
- [ ] Room presets (centre, accuracy, radius, use count); attendance defaults (window, fallback radius, projector counts, timetable prefill); timetable entity
- [ ] Reason quick-note presets; meeting defaults; per-event notification prefs; quiet hours
- [ ] Session/device list with revoke-one and revoke-all

Meetings
- [ ] Duration/ends_at, cameras-off-at-join, post-recap-to-chat, host/guest roles, COURSE/ORG access, invitee search
- [ ] Live counts vs roster; ICS export; authenticated deep links; reminders per user
- [ ] Per-student meeting minutes + presence result; recap (notes/slides) + post to section chat; ended summary (present count, canvas elements)
- [ ] LiveKit permissions: hand raise, allow mic (canPublish grant), mute one/all, remove + rejoin ban, end for all; reconnect flag; guest classification; chat persistence
- [ ] Presence check broadcast with server deadline, CHECK_OK with latency, missed → REVIEW

Canvas
- [ ] Seq/sync status; element info (owner, last editor, version, blocked-tries); host-directed rejection events; per-user colours; cursors
- [ ] Mode change, block **and unblock**, clear + undo-clear snapshot, restore one/group/all, erased list with labels
- [ ] Activity log rendering with aggregation, REJECTED/STALE entries, filter, pagination; stats counts
- [ ] Export PNG/SVG/PDF (in-meeting and post-meeting); canvas replay for "Recap & replay"
