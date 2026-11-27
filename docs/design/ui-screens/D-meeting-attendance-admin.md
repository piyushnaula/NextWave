> **Historical document (M11).** GPS attendance (geofence, rotating code, student phone flow, projector, room presets) and device binding were removed in M11; classroom attendance is now teacher roll call or CSV import. GPS/device content below is kept for history only — see [`07-roll-call-attendance.md`](../07-roll-call-attendance.md) for the current design.

# UI spec D — Meeting attendance, meeting recap, admin console

Source: designer export, 11 screens (`MeetingAttendance`, `MeetingRecap`, `MeetingTakeAttendance`, `AdminConsole`, `AdminOrg`, `AdminRoster`, `AdminAudit`, `AdminModeration`, `AdminUserDetail`, `AdminSettings`, `AdminSystem`). Every `.tpl.html`, `.css` and `.logic.js` was read in full. All example values below are mock data from the export; user-facing copy is quoted verbatim.

Conventions in this doc: `→ X.html` means the export links to that screen. "API (implied)" is a suggestion, not something the export defines. Status enums use the system design doc names (`PRESENT`, `ABSENT`, `REVIEW`, `EXCUSED`, ...).

---

## Cross-screen findings

### Shells and navigation

**Admin shell (all 8 admin screens).** Left sidebar (`aside`, flex-basis 240px, cream `#fffefb`, 2px ink right border), main column max-width 1280px, padding 40px 32px. Sidebar content, top to bottom:

1. Brand link → `AdminConsole.html`: 30px logo (ink rounded square, lime wave path) + "NextWave" (mono, uppercase, letter-spaced).
2. Nav items, in this exact order:

| # | Label | Target | Count badge |
|---|---|---|---|
| 1 | "Console" | `AdminConsole.html` | pending approvals count (`23` on every page; live `{{nPending}}` on Console) |
| 2 | "Users" | `AdminUserDetail.html` | — |
| 3 | "Org structure" | `AdminOrg.html` | — |
| 4 | "Roster import" | `AdminRoster.html` | — |
| 5 | "Moderation" | `AdminModeration.html` | open reports (`3`; live `{{nOpen}}` on Moderation) |
| 6 | "Audit log" | `AdminAudit.html` | — |
| 7 | "Policies" | `AdminSettings.html` | — |
| 8 | "System" | `AdminSystem.html` | — |
| 9 | "Reports" | `Reports.html` (not in this batch) | — |
| 10 | "Announce" | `ComposeAnnouncement.html` (not in this batch) | — |

Active item: lime fill, 2px ink border, 4px hard shadow (`.nav.on`). Count badge: mono 11px pill, ink background, lime text.

3. Footer (pinned to bottom with `margin-top:auto`, top hairline): "Admin Office" (name), "admin.office@gehu.ac.in" (only shown on AdminConsole), "admin" (role), "Sign out" link → `Main.html`.

**Meeting screens: no sidebar.** They use a focused top bar (cream, 2px ink bottom border): back link (mono, "← Back to meeting" or "← Meetings") + 2px vertical divider + bold context title + a right-aligned status chip/badge. `MeetingTakeAttendance` is a modal over the meeting room (dimmed video-tile grid behind).

Only the admin nav appears in this batch. Faculty/student navs are in other batches.

### Recurring components (details in each screen's section 7)

- **PageHeader**: Fraunces H1 (44–48px, weight 600) with one word wrapped in `.hl` (lime highlighter band behind the text); italic Fraunces subtitle 18px, colour `#3f3e39`; optional right-aligned action buttons (ghost + primary).
- **StatTile** (`.stat` / `.soft` / `.svc`): label (mono uppercase 11px), big number (Fraunces 32–36px, tabular numerals), optional mono muted caption; number colour = semantic (red `#c63b20`, amber `#8a5a00`, green `#0b6e53`). Grid `repeat(auto-fit, minmax(150–200px, 1fr))`.
- **Card** (`.card`): cream, 2px ink border, 18px radius, 4px hard ink shadow.
- **Badge** (`.badge`, mono uppercase 11px): `b-ok` lime (present/valid/active/done), `b-warn` amber (review/mismatch/duplicate/check), `b-bad` red (absent/invalid/blocked/removed), `b-mute` white-grey (guest/student/dismissed), `b-ink` ink+lime (head, "removed from group", type labels), `b-blue` (faculty).
- **Chip** (`.chip`): grey pill for metadata (rules, groups, file names, subjects, file types).
- **TabBar** (pill tabs, `role="tablist"`): active = lime fill + 2px ink border + 4px shadow; inactive = transparent. Used on AdminConsole (4 tabs) and AdminModeration (3 tabs).
- **SegmentedControl**: 2px ink bordered group, active segment ink fill with lime text. Used for attendance status filter, roster "All rows / Only problems", replay speed "1× / 4×".
- **Buttons**: `btn-p` (ink with lime text and lime shadow, primary), `btn-g` (white ghost), `btn-m` (lime with ink shadow, "go" action such as Approve or See result), `btn-d` (red-orange `#ff5b3a`, destructive: Remove message, Block user, Unlock & log it), `btn-sm` (30–32px tall).
- **ToggleRow** (`.tg`): label left, checkbox (18px, ink accent) or ON/OFF button right, hairline under.
- **Alert banners**: green success (`#e3f6ef` / `#a9e1cd` / `#0b6e53`), amber warning (`#fff5dc` / `#f3d48a` / `#8a5a00`), red danger (`#fff0ec` / `#c63b20`).
- **KeyValueList**: 2-column grid `1fr auto`, label left, bold mono value right (Data keeping, Backups, Class at a glance, attendance numbers).
- **ListRow** (`.row`): flex-wrap row with hairline separator; last row has no border.
- **EmptyState**: centred Fraunces 24px title + muted line (dashed border on Moderation).
- **Enter animation** `.pop`: lime flash fade on Console rows; slide-up fade on Moderation cards; slide-in on "Just answered" items.
- **Focus ring**: 2px `#3d44f0` outline, offset 2px, on every screen.

Typography: Inter (body), Fraunces (display), JetBrains Mono (labels, numbers, IDs), Caveat (handwriting on the canvas replay). Page background `#f4f2ea`, ink `#15161c`, lime `#ddf75b`, muted `#6f6c62`.

### Contradictions and gaps (resolve before building)

1. **Meeting attendance numbers don't add up.** TakeAttendance says "54 in call", answered caps at 49, so 5 should be "in call, not answered". It also says "NOT IN CALL 7" and "7 never joined → “absent”". MeetingAttendance shows Present 49 / Review 6 / Absent 6 / Guests 1 (49+6+6 = 61 roster). "Not in call at snapshot" ≠ "never joined": Pooja Negi left at 11:29, so she is not in the call but is REVIEW, not ABSENT. The 54 "in call" probably includes the 1 guest. **Decision:** count roster members and guests separately, and keep "not in call at snapshot" (left early + never joined) distinct from "never joined".
2. **"Left early ok if ≥ 70%"** (setup and policy label) suggests such students are fine (PRESENT). The "Rules used" strip and the background rules say "Left, but here ≥ 70% → **review**". Pick one meaning. The background (REVIEW/LEFT_EARLY) matches the rules strip; the "ok" wording is misleading.
3. **Rule precedence for students who left with < X% and < Y min.** Pooja Negi (left at 11:29, 28 of 55 min ≈ 51% < 70%) is shown as REVIEW "short stay", not ABSENT. So "not connected, < X%" falls through to SHORT_STAY → REVIEW. The rules never produce ABSENT for someone who joined. Define the order explicitly (proposal: never joined → ABSENT; connected at snapshot → answered ? PRESENT : REVIEW/NO_RESPONSE; not connected → ≥X% ? REVIEW/LEFT_EARLY : REVIEW/SHORT_STAY; then any total < Y min → REVIEW/SHORT_STAY overrides PRESENT).
4. **A "reconnecting at snapshot" reason exists** (Arjun Bisht: "Reconnecting at snapshot · here 95%"). This needs a reconnect grace window around the snapshot instant. It is not in the background rules.
5. **An EXCUSED status exists.** The Absent row offers "Present" / "Excused", and the audit entry reads "58 present, 5 absent, 1 excused". The background lists only PRESENT/ABSENT/REVIEW. The ERP "Status words" option (`PRESENT / ABSENT` or `P / A`) has no word for EXCUSED (or for any leftover REVIEW).
6. **Finalize while live.** MeetingAttendance shows the chip "meeting still live" but offers "Finalize & lock". Decide whether finalizing is allowed before the meeting ends (and what happens to later joins).
7. **The presence-check timer ignores the setup choice.** Logic always counts down 60 s whatever "Answer in" says. With the check off, `start` jumps to "done" with `answered = 54`, so the copy reads "54 said “I’m here”", which is false. Copy for the no-check path is needed (for example "54 in the call → present").
8. **"Run again" means several snapshots per meeting.** Which one counts? (Latest? Union? Each one stored?) The background assumes one snapshot.
9. **Roster import: does it create sections?** Row 90 says "Section D does not exist. Create it first." (invalid). The finish message says "4 new sections got a chat group automatically." These conflict.
10. **Roster counters don't reconcile:** Rows 196, Valid 188, Invalid 3, Duplicates 3, ID mismatch 2 → 188+3+3 = 194. Mismatch rows are "Imported and flagged", so they are probably inside "Valid", which leaves 2 rows unexplained (maybe a header or blank lines). Define the counter semantics.
11. **Piyush Naula is both a mismatch and a match.** The AdminConsole ID-mismatch tab lists him (email 230111547 vs roster 230111574). AdminUserDetail shows him with the badge "ID matches roster". Mock-data inconsistency; the badge must be data-driven.
12. **ID mismatch count:** the stat tile says 4, the table shows 2 rows.
13. **No standalone users list.** The nav item "Users" goes to `AdminUserDetail.html` (a single user). The list is the "Users & roles" tab on AdminConsole, and "← All users" goes back to `AdminConsole.html`. Recommend a real `/admin/users` list route.
14. **Settings duplicated across screens.** "Device limit per student" appears on AdminConsole › Devices and as "Devices per student" on Policies. Feature switches appear on AdminAudit (4 switches, checkboxes, no Push) and AdminSystem (5 switches including "Push notifications", ON/OFF buttons). Retention values appear on AdminAudit (read-only) and Policies (editable). These need one source of truth each.
15. **Role from roster vs manual role pick.** The policy copy says "The role always comes from the roster. The email only gives us the ID." Yet pending approvals let the admin pick Student/Faculty/Head/**Admin**, and Users & roles has "Change role". Define who can grant Admin and whether manual roles survive the next roster import.
16. **Student email regex.** The policy shows `firstnamelastname.ENROLLMENT_ID@gehu.ac.in`; the logic regex `^([a-z]+)\.(\d{6,12})@gehu\.ac\.in$` rejects hyphens, digits or dots in the name part. The staff pattern `^[a-z]+\.[a-z]+@gehu\.ac\.in$` rejects names like `a.b.c` or `name2`. These patterns should be configurable, or at least tested against real GEHU addresses.
17. **"Finalize & lock" and "Open attendance" go to `SessionSummary.html`** (the GPS session summary screen), which confirms one shared session/record model for GPS and meeting attendance, as the footnote says.
18. **"See full record" on AdminUserDetail → `MyAttendance.html`** (the student's own view). An admin needs a "view student's attendance" variant scoped by userId.
19. **AdminOrg detail always shows "Teachers in this section".** The card is the same whichever node type is selected (it should change for course/year), and the section display name is hard-coded as "B.Tech · {year} · {section}" (should be built from the tree).
20. **Moderation report on a blocked file.** Report 3 is an `.exe` with history "File blocked by upload check". If the upload was blocked, it is unclear what message is left to remove. Define what a blocked upload leaves in chat (a placeholder?).

---

## 1. MeetingAttendance — review screen for a meeting's attendance

### 1. Route + role
- `/meetings/:meetingId/attendance` (or `/sessions/:sessionId` for a meeting-type attendance session; the export funnels finalize into `SessionSummary`).
- Roles: **faculty** host of the meeting / assigned teacher of the section (edit + finalize); **head** (read; edit only if policy allows); **admin** (read; unlock is on AdminAudit). Students: no access.

### 2. Layout
- **No sidebar.** Top bar: "← Back to meeting" → `MeetingRoom.html` | divider | **"DBMS · Normalization · 2023 · Section A"** (subject · topic · year · section) | right chip "meeting still live".
- Main (max 1280px, padding 32px 24px):
  1. Header row (flex, space-between, wrap):
     - Left: chip row: badge `review` (amber, session status) · chip "snapshot 11:32:10" · chip "presence check 60 s" · chip "min stay 40 min". H1 **"Meeting attendance"** with `hl` on "attendance" (44px). Italic subtitle: "Who is really here comes from their GEHU login — never from a display name."
     - Right: buttons "Export CSV" (ghost) and "Finalize & lock" (primary, link → `SessionSummary.html`).
  2. Stat grid (auto-fit, min 150px), 5 tiles:
     - "On roster" **61**
     - "Present" **49**, caption "in call + said “I’m here”"
     - "Needs review" **6** (amber)
     - "Absent" **6** (red), caption "never joined"
     - "Guests" **1**, caption "not counted"
  3. "Rules used" strip (soft cream box, 1px hairline border, 18px radius, wraps), label "Rules used" then:
     - "In call at snapshot + answered → **present**"
     - "In call, no answer → **review**"
     - "Left, but here ≥ 70% → **review**"
     - "Stayed < 40 min → **review**"
     - "Never joined → **absent**"
  4. Card with the table:
     - Card header: segmented filter "Present 49" | **"Review 6"** (active) | "Absent 6" | "Guests 1"; on the right a legend: black bar = "in call", red tick = "snapshot", and the time range "11:00 → 11:55".
     - Table (horizontal scroll, min-width 960px). Columns: "Student" | "Time in call" | "Minutes" | "“I’m here”" | "Status · why" | "Change".
  5. Footnote (muted 12px): "Same review, finalize, audit and appeal flow as GPS attendance. Both are saved in one place, so reports treat them the same."

### 3. Data shown
**Meeting / session:** subject "DBMS", topic "Normalization", year "2023", section "Section A", live state ("meeting still live"), session status (`review` = has unresolved REVIEW rows), snapshot time "11:32:10", presence-check duration "60 s", min stay "40 min", left-early threshold "70%", meeting window start/end "11:00 → 11:55".

**Counts:** on roster 61; present 49; needs review 6; absent 6; guests 1 (excluded from counts).

**Per student row** (example rows, all from mock data):

| Name | Enrollment | Timeline segments (as % of meeting) | Minutes | “I’m here” | Status | Reason | Change actions |
|---|---|---|---|---|---|---|---|
| Nitin Rautela | 230111612 | 2–42%, 50–98% | 49 | "no answer" (red) | review | "In call, did not answer check" | Present / Absent |
| Pooja Negi | 230111619 | 4–54% | 28 | "—" | review | "Left at 11:29 · short stay" | Present / Absent |
| Arjun Bisht | 230111604 | 0–55%, 62–99% | 52 | "—" | review | "Reconnecting at snapshot · here 95%" | Present / Absent |
| Kriti Tiwari | 230111608 | 0–100% | 55 | "✓ 4 s" (green) | present | — | "system" (decided_by) |
| Riya Chauhan | 230111611 | 0–100% | 55 | "✓ 9 s" | present | — | "system" |
| Manish Rana | 230111616 | none | 0 | "—" | absent | "Never joined" | Present / Excused |
| Neha Bhatt (guest row, tinted `#f4f2ea`) | "230111523 · Section B" | 10–70% (grey bar `#a19d90`) | 33 | "—" | guest | "Not on this roster · shown, not counted" | none |

**Derived values:**
- Timeline: join/leave intervals turned into left/width percentages of meeting duration; snapshot marker at (snapshot − start)/duration (58% in mock).
- Minutes = sum of connected intervals.
- "here N%" = minutes / meeting duration.
- “I’m here” = response latency in seconds after the prompt ("✓ 4 s"), or "no answer" (connected but no response), or "—" (no prompt received / not connected).
- `decided_by` = "system" for automatic decisions, otherwise the teacher.
- Guests = participants whose authenticated user is not in this session's roster; their own section is shown.

### 4. Actions
- **"← Back to meeting"** → meeting room.
- **Status filter** (segmented): Present / Review / Absent / Guests with live counts. Filters the table client-side. Default: **Review** (put unresolved rows first).
- **Row "Present" / "Absent"** (REVIEW rows): override the status. API (implied) `PATCH /attendance-sessions/:id/records/:userId {status, reason}`. Logged as `attendance.edit` in the audit log (example audit text: "230111548 review → absent — “Shared phone confirmed”"), so **a reason should be captured**; the export shows no reason input (add an inline popover or prompt). Updates counters and `decided_by`.
- **Row "Present" / "Excused"** (ABSENT rows): override to PRESENT or EXCUSED (reason required).
- Auto-PRESENT rows show "system" and no buttons. Overriding a system PRESENT is not offered; decide whether to allow it.
- Guest rows: no actions.
- **"Export CSV"**: download the CSV in the system-design columns (`enrollment_id, name, email, section, status, decided_by, reason, join_time, leave_time, total_minutes, presence_check, note`) or in the ERP column profile from Policies. Can be async ("CSV export" job queue on AdminSystem).
- **"Finalize & lock"**: lock the session → `SessionSummary` (GPS-shared). Should be blocked, with a message, while REVIEW rows remain (not shown in the export; recommend "Resolve 6 rows in review before finalizing"). Logged as `attendance.finalize` with a tally summary ("58 present, 5 absent, 1 excused").

### 5. States & interactions from logic.js
- Logic is empty (`renderVals() { return {}; }`). The screen is static. Everything above is the intended behaviour inferred from the markup.
- States to implement: live meeting vs ended; session `open/review/final`; per-row pending override; filter selection; empty filter result (no copy provided; suggest "No one in this list").
- Live: while the meeting is live, timelines and minutes should update (or refresh on focus).

### 6. Features implied beyond the background
- **Per-session policy snapshot**: the chips show the thresholds actually used (60 s, 40 min, 70%). Store the rule parameters on the session at snapshot time, because Policies "apply to new sessions".
- **Presence-check response latency** stored per user (seconds), shown as "✓ 4 s". CSV `presence_check` should carry `answered/no_answer/not_prompted` and possibly the latency.
- **Reconnect grace** at the snapshot (the "Reconnecting at snapshot" reason).
- **Reason codes** with display text: `NO_RESPONSE` ("In call, did not answer check"), `SHORT_STAY` ("Left at HH:MM · short stay"), `LEFT_EARLY`, `RECONNECTING` ("Reconnecting at snapshot · here 95%"), `NEVER_JOINED` ("Never joined"), `GUEST` ("Not on this roster · shown, not counted").
- **EXCUSED** status.
- **Guest detection** uses the participant's real roster section (shows "Section B").
- **Join/leave interval history** per participant (multiple segments) with server timestamps.
- Shared attendance store with GPS sessions (`session.mode = gps | meeting`); same finalize/unlock/appeal pipeline.
- **Live meeting state** available to the attendance screen.

### 7. Reusable components
- `AttendanceTimelineBar` (14px bar, ink segments, red 2px snapshot tick; grey variant for guests; empty for absent).
- `StatusBadge` (present/review/absent/guest/excused) + reason subline.
- `StatusSegmentedFilter` with counts.
- `RulesUsedStrip` (also usable on SessionSummary).
- `FocusTopBar` (back link + context title + status chip).
- `StatTile` grid.

---

## 2. MeetingRecap — "After-class pack"

### 1. Route + role
- `/meetings/:meetingId/recap`.
- Roles: section **students** and **faculty** of the meeting. Elements marked "teacher only" (Attendance · CSV, "Class at a glance") are hidden from students. Admin/head read.

### 2. Layout
- **No sidebar.** Top bar: "← Meetings" → `Meetings.html` | divider | **"DBMS · ER diagrams · Tue 20 Oct"** | right badge (muted) "ended 11:56".
- Main (max 1280px):
  1. H1 **"After-class pack"** with `hl` on "pack". Italic subtitle: "The board, step by step. Notes and highlights went to the section chat."
  2. **Canvas replay card**: header strip with label "Canvas replay" (left) and the current event label (right, mono bold, e.g. "#212 You wrote a label"). Stage 380px tall, dotted-grid background (22px), absolutely positioned elements. Footer controls: Play/Pause button (primary sm, fixed 92px), range slider (aria-label "Replay position"), "{step} / {max}" counter, speed segmented "1×" (active) | "4×".
  3. Grid (auto-fit, min 300px), three cards:
     - **"Downloads"**: four full-width ghost buttons with label left and meta right: "Canvas · PDF" (1.2 MB), "Canvas · PNG" (840 KB), "Canvas · SVG" (310 KB), "Attendance · CSV" ("teacher only").
     - **"Posted to Section A chat"**: a preview of the chat post (bordered box): title "DBMS · ER diagrams — class notes", file chip with ink `pdf` badge "canvas-er-diagrams.pdf", muted line "Highlights: weak entities, total participation, the “Course–Faculty” example." Below: checkbox (checked) "Post a pack after every class".
     - **"Class at a glance · teacher only"**: key-value list: "Present" **55 of 61**; "Presence check answered" **53**; "Canvas drawers" **14**; "Changes undone by rules" **3**; "Chat messages" **41**. Full-width primary button "Open attendance" → `SessionSummary.html`.

### 3. Data shown
- Meeting: subject "DBMS", topic "ER diagrams", date "Tue 20 Oct", end time "ended 11:56", section "Section A".
- Replay elements (mock): `{at, who, colour, text, x, y, box}`. "Course" (You, ink, box), "Faculty" (You, box), "— teaches →" (Aman, blue `#3d44f0`), "weak entity?" (Riya, amber `#e39b0b`), "Section (weak)" (Saurabh, green `#0f9d77`, box), "double border = weak" (You, red `#c63b20`). Each element carries an author tag (coloured pill with the author's name; "You" for the viewer).
- Event labels, indexed by step: "Empty board", "#14 You drew a box “Course”", "#38 You drew a box “Faculty”", "#61 Aman drew an arrow", "#97 Riya wrote a note", "#140 Saurabh drew “Section”", "#212 You wrote a label". The `#N` is the change-log sequence number.
- Export sizes: PDF 1.2 MB, PNG 840 KB, SVG 310 KB.
- Chat post: title, attached PDF filename, highlights text.
- Stats: present/roster, presence answers, distinct canvas drawers, changes reverted by canvas-permission rules, chat messages during the meeting.

### 4. Actions
- **Play/Pause**: toggles autoplay; at the end, Play restarts from 0.
- **Slider seek**: jump to step N and pause.
- **Speed 1× / 4×**: change the tick interval (static in the export).
- **Download buttons**: download a server-rendered export of the final board as PDF/PNG/SVG; "Attendance · CSV" (teacher only) = same CSV as MeetingAttendance.
- **"Post a pack after every class"** checkbox: persists a per-teacher or per-section preference (API implied `PATCH /sections/:id/settings {auto_post_pack}` or a per-user preference).
- **"Open attendance"** → attendance session summary.
- "← Meetings" → meetings list.

### 5. States & interactions from logic.js
- State: `step` (initial **6** = final board), `playing` (false).
- Timer: `setInterval` every **900 ms**. When playing, step = step ≥ 6 ? 0 : step + 1, so autoplay **loops forever** (it wraps to 0 and continues; it never pauses at the end).
- `toggle`: flips `playing`; when starting from the last step, resets to 0.
- `seek`: sets step from the slider and sets `playing=false`.
- Element visibility: shown when `step >= el.at` (opacity 1, no transform), otherwise opacity 0 and translateY(8px); CSS transition .35s.
- `playLabel`: "Play" / "Pause". `eventLabel` = events[step].
- Speed buttons have no handler (to be implemented).
- Product decision: should autoplay stop at the end instead of looping?

### 6. Features implied beyond the background
- **Canvas change log with monotonically increasing sequence numbers** per board (#14, #38 ...), author, op type ("drew a box", "drew an arrow", "wrote a note", "wrote a label"), and payload. Replay reconstructs state at step N. For real boards (hundreds of ops), step through ops or time buckets, possibly using snapshots ("Canvas snapshot" job on AdminSystem) as keyframes.
- **Human-readable op summaries** generated from ops.
- **Per-user author colour** on the canvas.
- **Server-side export rendering** of the board to PDF/PNG/SVG, with file sizes known (stored artifacts).
- **Auto post-meeting pack to section chat**: a system/teacher message with the PDF attachment and a "Highlights" line. Where highlights come from is unspecified (teacher-written? auto-summarised? derived from canvas labels?). If auto-generated, it is an AI feature needing an interface and review.
- **Setting `auto_post_pack`** (default checked).
- **Meeting stats aggregation**: distinct drawers, count of "changes undone by rules" (canvas permission enforcement, e.g. "edit own only" mode rejecting or reverting edits), chat message count during the meeting window.
- **Role-gated recap fields** ("teacher only").

### 7. Reusable components
- `CanvasReplayPlayer` (stage + transport: play/pause, slider, step counter, speed segmented).
- `DownloadButton` (label + size/meta).
- `ChatPostPreview` (title, file chip, highlights).
- `KeyValueList`.
- `FocusTopBar`.

---

## 3. MeetingTakeAttendance — snapshot + presence-check modal

### 1. Route + role
- Modal over the meeting room: `/meetings/:meetingId?panel=attendance` or `/meetings/:meetingId/attendance/take`.
- Role: meeting **host** (faculty). Students see the "I’m here" pop-up (a different screen, not in this batch).

### 2. Layout
- Background: meeting room header (logo, "DBMS · Normalization", subline "2023 · Section A · 54 in call · you are host") and a 6-column grid of 12 dark video tiles (16:10).
- Overlay: ink at 55% opacity, centred dialog (max 560px, 22px radius, 8px hard shadow, spring-in animation), `role="dialog" aria-modal="true" aria-labelledby="ta-title"`.
- Three mutually exclusive phases:

**Setup**
- Label "Meeting attendance"; H2 **"Take a snapshot"** (`hl` on "snapshot", 32px).
- Muted: "We note who is in the call now, by their GEHU login. Then compare with the Section A roster (61)."
- Toggle row "Presence check pop-up (“I’m here”)" (checkbox, default on).
- 3-column selects:
  - "Answer in": `60 s` (default) / `30 s` / `90 s`
  - "Left early ok if": `≥ 70%` (default) / `≥ 80%`
  - "Short stay": `< 40 min` (default) / `< 30 min`
- Toggle row "Show guests from other sections (not counted)" (default on).
- Buttons: "Cancel" (link → `MeetingRoom.html`) and "Take attendance now" (primary).

**Live**
- Row: label "Snapshot taken 11:32:10" + countdown pill (lime) "{secs} s left".
- H2 "Waiting for “I’m here”".
- Three counter boxes: "ANSWERED" (lime) {answered}; "IN CALL, NOT YET" (white) {waiting}; "NOT IN CALL" (light red) **7**.
- Progress bar (12px, pill): width = answered/54.
- Label "Just answered" + list of the 3 latest names with "✓" (slide-in animation).
- Buttons: "Stop early" and "See result" (lime `btn-m`, link → `MeetingAttendance.html`).

**Finished**
- Label "Check finished"; H2 "{answered} said “I’m here”."
- Muted: "{waiting} in the call did not answer → “review”. 7 never joined → “absent”. You decide the rest."
- Buttons: "Run again" and "Review & finalize" (lime, link → `MeetingAttendance.html`).

### 3. Data shown
- Meeting: subject, year, section, in-call count (54), host flag ("you are host").
- Roster size for the section (61).
- Snapshot timestamp (11:32:10).
- Live counters: answered, in call not yet answered (= in-call − answered), not in call (roster − in-call roster members: 7).
- Recent responders' names (mock list: Kriti Tiwari, Riya Chauhan, Aman Rawat, Saurabh Bhandari, Pooja Negi, Tushar Rawat, Manya Bisht, Rohan Pant).

### 4. Actions
- **Presence-check toggle**: enables or disables the pop-up. When off, "Take attendance now" goes straight to Finished (no countdown).
- **Selects**: per-session overrides of the policy defaults (answer time, left-early %, short stay). Defaults come from Policies › Meeting attendance.
- **Show guests toggle**: whether guests appear in results (always "not counted").
- **"Take attendance now"**: API (implied) `POST /meetings/:id/attendance-snapshots {presence_check, answer_seconds, left_early_pct, short_stay_min, show_guests}`. The server records the connected participant set (by authenticated user, never display name) and broadcasts the "I’m here" prompt to connected students via realtime. Responses: `POST /attendance-snapshots/:id/presence` (student), pushed live to the host.
- **"Stop early"**: closes the response window now (`POST .../close`).
- **"See result"** / **"Review & finalize"** → MeetingAttendance.
- **"Run again"**: back to setup (a new snapshot).
- **"Cancel"**: close the modal, back to the room.

### 5. States & interactions from logic.js
- State: `phase` (`'setup' | 'live' | 'done'`), `check` (true), `s` (60), `answered` (0).
- `start`: when check is on → `phase='live', s=60, answered=0`; when off → `phase='done', answered=54` (treats everyone in call as answered; see contradiction 7).
- Interval 1000 ms (only in live): if `s <= 1` → `s=0, phase='done'`; else `s -= 1` and answered grows by a random 0–3, capped at **49**.
- `waiting` = 54 − answered; bar width = round(answered/54·100)%, transition .6s.
- `recent` = 3 names rotating from the mock list; `['—']` when nobody has answered yet.
- `stop` → done; `reset` → setup, s=60, answered=0.
- Countdown is hard-coded to 60 regardless of the "Answer in" choice (bug: it must use the selected value).
- "NOT IN CALL 7" is static.

### 6. Features implied beyond the background
- **Per-session override of policy thresholds** (answer time 30/60/90 s; left-early 70/80%; short stay 30/40 min); persisted on the snapshot/session.
- **"Show guests" flag** per session.
- **Realtime presence prompt** to students plus live response stream to the host (counter and "just answered" feed). Needs a socket event channel per meeting.
- **Server-authoritative countdown** (deadline timestamp; students who answer after the deadline count as no answer).
- **Multiple snapshots per meeting** ("Run again"). Needs a rule for which snapshot is authoritative.
- **Stop early** (manual close of the window).
- **Path with the presence check disabled** (snapshot only: connected → PRESENT?). Confirm the rule.
- Host-only permission check.

### 7. Reusable components
- `Modal` (overlay + spring animation, aria).
- `ToggleRow`.
- `LabeledSelect`.
- `CountdownPill`.
- `CounterBox` (three colour variants).
- `ProgressBar` (pill).
- `LiveFeedList` ("Just answered").

---

## 4. AdminConsole — "Admin console"

### 1. Route + role
- `/admin` (tabs as `?tab=pending|users|mismatch|devices` or nested routes).
- Role: **admin** only.

### 2. Layout
- Admin shell, active nav "Console" with count `{{nPending}}` (23). The footer shows the email "admin.office@gehu.ac.in".
- Header: H1 **"Admin console"** (`hl` on "console", 48px). Italic subtitle: "Who gets in, what role they have, and where they belong. Every change is logged." Right: "Audit log" (ghost → `AdminAudit.html`), "Import roster" (primary → `AdminRoster.html`).
- Stat grid (auto-fit, min 160px), 6 tiles:
  - "Users" **19,842**, caption "18,610 students"
  - "Pending" **{nPending}** (red), caption "not in roster"
  - "ID mismatch" **4** (amber), caption "email vs roster"
  - "Sections" **312**, caption "in 14 courses"
  - "Live now" **18**, caption "attendance sessions"
  - "Online" **4,120**, caption "connections"
- TabBar: "Pending approvals" | "Users & roles" | "ID mismatches" | "Devices".
- Tab panels:
  - **Pending approvals**: card list; each row has name, email (mono), note (muted); Role select; Section select; "Approve" (lime sm); "Reject" (ghost sm).
  - **Users & roles**: 2-column filter bar (`1fr 200px`): search input + role select; then a card list of users.
  - **ID mismatches**: card table: "Student" | "From email" | "From roster" (red bold) | "Fix"; card footnote.
  - **Devices**: card; header row with label "Device limit per student" + select; then a list of flags and requests.

### 3. Data shown
- **Global stats**: total users 19,842; students 18,610; pending count; ID mismatches 4; sections 312; courses 14; live attendance sessions 18; online socket connections 4,120.
- **Pending sign-up** `{name, email, note}`:
  - Kavya Rawat · kavyarawat.240121088@gehu.ac.in · "signed up 21 Oct 09:12 · email verified by OTP · ID 240121088"
  - Sahil Kumar · sahilkumar.250111302@gehu.ac.in · "signed up 20 Oct · late admission?"
  - Dr. Anita Semwal · anita.semwal@gehu.ac.in · "signed up 19 Oct · no enrollment ID (staff pattern)"
  - The note combines signup time, OTP-verified flag, parsed enrollment ID or "staff pattern", and a hint ("late admission?", which suggests an auto-heuristic: ID prefix 25… is a newer batch).
- **Role options**: Student, Faculty, Head, Admin. **Section options**: "B.Tech · 2024 · A", "B.Tech · 2024 · B", "B.Tech · 2025 · A", "— no section —".
- **Users & roles rows**: name, email, role badge, context, action:
  - Dr. Meera Joshi · meera.joshi@gehu.ac.in · `faculty` (blue) · "teaches 2023 A, B · 2024 C" · "Change role"
  - Prof. Rakesh Bisht · rakesh.bisht@gehu.ac.in · `head` (ink) · "B.Tech CSE" · "Change role"
  - Piyush Naula (link → `AdminUserDetail.html`) · piyushnaula.230111547@gehu.ac.in · `student` · "2023 · B · 2 devices" · "Change role"
  - Rahul Negi · rahulnegi.230111548@gehu.ac.in · `blocked` (red) · "blocked 18 Oct · shared device" · "Unblock"
- **ID mismatches**: Piyush Naula: email 230111547 vs roster 230111574; Sneha Thapa: 230111566 vs 230111656.
- **Devices**: limit select (2 devices default / 1 device / 3 devices). Flags: "Phone used by 2 students" · "230111548, 230111551 · this week" · badge `check` · "See sessions". Request: "Kavya Rawat asks for a reset" · "lost phone · 2 of 2 used" · "Reset devices".

### 4. Actions
- **Tabs**: switch panel.
- **Approve**: API (implied) `POST /admin/pending-users/:id/approve {role, section_id}`. Removes the row; audit `user.approve` (example audit text: "kavyarawat.240121088 → student · btech/2024/A"). The role and section selects travel with the request. "— no section —" is allowed (staff).
- **Reject**: `POST /admin/pending-users/:id/reject` (reason optional, not shown). Removes the row. Decide whether the user is notified or blocked from signing up again.
- **Users search** "Search name, email or enrollment ID" + **role filter** ("Any role", Student, Faculty, Head, Admin) → `GET /admin/users?q=&role=` (paginated; 19,842 users, so paginate on the server).
- **"Change role"**: opens a role change UI (not designed). Audit `user.role` (example: "rakesh.bisht faculty → head (B.Tech CSE)"). A head role is scoped to a course.
- **"Unblock"**: `POST /admin/users/:id/unblock` (audit).
- Name link → user detail.
- **"Use email ID" / "Use roster ID"**: resolve the mismatch. Either set the user's enrollment_id from the email-parsed value (and fix the roster entry) or adopt the roster value. Audit-logged. Until resolved: "Until fixed, these students can chat but cannot mark attendance." (attendance gate).
- **Device limit select**: updates the policy `devices_per_student` (duplicate of Policies).
- **"See sessions"**: show the attendance submissions/sessions made from the shared device (no screen designed; probably filters the audit log or a device-sessions view).
- **"Reset devices"**: clear the student's linked devices (approve the reset request). Audit.

### 5. States & interactions from logic.js
- State: `tab` ('pending' default), `pending[]` (3 items with key `k`).
- `nPending` = **20 + pending.length** (mock: 20 more beyond the 3 shown). Feeds both the sidebar badge and the stat tile.
- Approve/Reject both just remove the row (`drop(k)`); no confirmation, no toast.
- Empty state (pending list empty): "No one waiting" / "New sign-ups not in the roster show here."
- Tab style: active = lime + ink border + 4px shadow.
- New rows animate with a lime flash (`.pop`).
- Recommend: optimistic removal with undo or error toast; disable both buttons while the request is in flight.

### 6. Features implied beyond the background
- **Pending sign-up queue**: users who verified email by OTP but are not in the roster. Store signup time, OTP-verified flag, enrollment ID parsed from the email, staff-pattern flag, and heuristic hints ("late admission?").
- **Manual role + section assignment on approval** (overrides "role from roster" for non-roster users).
- **Role set**: student, faculty, head (scoped to a course), admin.
- **Block/unblock** with a reason and date ("blocked 18 Oct · shared device").
- **ID mismatch resolution workflow** with two resolution choices, plus an **attendance gate** for unresolved users (chat allowed).
- **Device registry per user** with a limit; **shared-device detection** (same device fingerprint used by ≥ 2 students within a window, "this week"); **student-initiated device reset request** ("asks for a reset", reason "lost phone", usage "2 of 2 used"). Needs a request entity and an admin approve action.
- **Live metrics**: count of live attendance sessions, online socket connections, course/section totals.
- User list search across name/email/enrollment ID with role filter.
- Faculty teaching-assignment summary ("teaches 2023 A, B · 2024 C").

### 7. Reusable components
- `AdminShell` (sidebar with nav and counts, footer).
- `PageHeader`, `StatTile` grid, `TabBar`.
- `PendingUserRow` (identity block + inline selects + approve/reject).
- `UserRow` (name, email, role badge, context, action).
- `RoleBadge` (student/faculty/head/admin/blocked).
- `MismatchTable`.
- `DeviceFlagRow`.
- `EmptyState`.
- `InlineSelect` (`.sel`, 32px).

---

## 5. AdminOrg — "Org structure"

### 1. Route + role
- `/admin/org` (optionally `/admin/org/:unitId`).
- Role: **admin** (a head could get a read-only view of their own course; not designed).

### 2. Layout
- Admin shell, active "Org structure".
- Header: H1 **"Org structure"** (`hl` on "structure"). Subtitle: "University → Course → Year → Section. Chat groups and announcement targets follow this tree." Right: "Fill from CSV" (ghost → `AdminRoster.html`).
- Two columns (flex-wrap, gap 24): left **tree card** (flex 1, min 320px); right column (flex 2, min 480px) with three cards stacked.
  - **Tree card**: search input "Find a course or section" (38px); tree list; "+ Add course" (full-width ghost sm).
  - **Unit detail card**: type badge (ink, e.g. "Section") + mono path ("btech/2023/B"); H2 name ("B.Tech · 2023 · Section B", 32px); 3 mini tiles: "Students" {count}, "Teachers" **5**, "Chat group" "✓ auto-created" (green); actions "Rename", "Move", "+ Add child", "Archive".
  - **"Teachers in this section"** card: rows with teacher name, subject chip, "Remove"; footer form: teacher select ("Choose a teacher…", "Dr. Anita Semwal", "Mr. Deepak Joshi"), "Subject" input, "Assign" (primary, 40px).
  - **"Timetable & room presets · optional"** card: table rows {days+time, subject, room, mode/radius}; footnote.

### 3. Data shown
- **Tree nodes** `{id, name, type, count, depth, parent, path}`:
  - GEHU (org, 19,842) › B.Tech CSE (course, 1,146) › 2023 (year, 185) › Section A (61) / Section B (64) / Section C (60); 2024 (year, 182) › Section A (63) / Section C (58); BCA (course, 640) › 2025 (year, 212); MBA (course, 380).
  - Type labels: org → "University", course → "Course", year → "Year", section → "Section".
  - Row shows expand arrow (▾ open / ▸ closed / · leaf), name, type (mono uppercase), count (students; at org level it equals total users).
- **Selected unit**: type label, path, display name, student count, teacher count (5), chat group status.
- **Teachers in section** (name, subject): Dr. Meera Joshi (DBMS), Prof. Arjun Rawat (Operating Systems), Ms. Sakshi Pant (Computer Networks), Dr. Vivek Bisht (DAA), Ms. Ritu Negi (Software Engg.).
- **Timetable presets**: "Mon–Fri 09:00" DBMS Room 204 "radius 30 m"; "Mon, Wed 10:00" Operating Systems "Online" "meeting"; "Tue, Thu 11:30" CN Lab "Lab 3" "radius 20 m".

### 4. Actions
- **Tree node click**: selects the node; if it has children, also toggles expanded/collapsed.
- **Search** "Find a course or section": filter the tree (no logic in the export; implement as filter plus auto-expand of matching ancestors).
- **"+ Add course"**: create a course under the university.
- **"Rename"**, **"Move"** (reparent; e.g. move a section to another year, which affects chat group and announcement targeting), **"+ Add child"** (course → year → section; sections are leaves), **"Archive"** (soft delete; needs a confirmation that explains the effect on chat group, students and attendance history; not designed).
- **Teacher "Remove"**: unassign a teacher-subject from the section (confirm; audit).
- **Assign**: `POST /org-units/:sectionId/teaching-assignments {teacher_id, subject}`. Validation needed: teacher required; subject required (non-empty); no duplicate teacher+subject. The teacher dropdown lists faculty users (searchable for scale).
- Timetable presets: display only in the export; add/edit UI not designed ("optional").
- "Fill from CSV" → roster import.

### 5. States & interactions from logic.js
- State: `sel` ('b23B'), `open` map ({gehu, btech, b23: true; b24, bca: false}).
- `visible(n)`: every ancestor open. `hasKids(id)`.
- `pick`: set `sel=n.id`; when the node has children, toggle `open[n.id]`.
- Row style: indentation `10 + depth·18` px; sections weight 500, others 700; selected = lime + ink border + 3px shadow.
- `selName`: for a section, "B.Tech · " + parent year name + " · " + section name (hard-coded "B.Tech"; should use the course short name); otherwise the node name.
- Teachers count (5), teacher list, and timetable are static, whatever is selected.

### 6. Features implied beyond the background
- **Org unit tree** with types (university/course/year/section), materialised **path slugs** (`btech/2023/B`, used as the CSV "Unit" and in audit text), student counts aggregated per level.
- **Chat group auto-created per unit** (at least per section; course-level groups exist too: "Chat: B.Tech CSE (read only)" on UserDetail). Moving or archiving a unit must update group membership.
- **Announcement targeting by tree node.**
- **Unit lifecycle**: rename, move (reparent), add child, archive (soft delete, keep history).
- **Teaching assignments** = (teacher, section, subject) triples; a teacher can teach several sections ("teaches 2023 A, B · 2024 C").
- **Timetable slots + room presets**: days of week, start time, subject, room name, geofence radius (20/30 m), or "Online/meeting" mode. Rooms need stored coordinates. Used to prefill section, subject and room when a teacher starts attendance.
- Teacher count per unit.

### 7. Reusable components
- `TreeView` (indentation, expand arrows, type label, count, selected style).
- `UnitDetailCard` (type badge + path + name + mini-tiles + action row).
- `MiniTile`.
- `AssignmentRow` (name + subject chip + remove).
- `InlineAddForm` (select + input + button).
- `TimetableTable`.

---

## 6. AdminRoster — "Roster import"

### 1. Route + role
- `/admin/roster` (import detail could be `/admin/roster/imports/:importId`).
- Role: **admin**.

### 2. Layout
- Admin shell, active "Roster import".
- Header: H1 **"Roster import"** (`hl` on "import"). Subtitle: "Upload a CSV. Every row is checked before anyone is added, moved or given a role." Right: "Download template" (ghost).
- **Columns card**: label "Columns"; mono "email, name, enrollment_id, role, course, year, section, subject"; muted "role = student / faculty / head. Teachers need subject. Only @gehu.ac.in emails are accepted." Right: current file name "btech-2023-roster.csv" + "Choose another file" (primary).
- **Validation summary** (5 soft tiles, auto-fit, min 150px): "Rows" **196**; "Valid" **188** (green); "Invalid" **3** (red); "Duplicates" **3** (amber); "ID mismatch" **2** (amber).
- **Pre-import bar** (only before import): segmented "All rows" (active) | "Only problems"; primary "Import 188 valid rows".
- **Import job card** (after start): spinner + "Importing…" / "Import finished"; "{done} / 188"; progress bar (14px). When finished: "See sections" (primary → `AdminOrg.html`), "Download skipped rows" (ghost), muted "4 new sections got a chat group automatically. 37 students were moved between sections."
- **Preview table** card (min 860px): "Row" | "Status" | "Email" | "Role" | "Unit" | "Notes".
- **"Recent imports"** label + card list.

### 3. Data shown
- **File**: name "btech-2023-roster.csv".
- **Summary counts**: rows 196, valid 188, invalid 3, duplicates 3, ID mismatch 2.
- **Preview rows** (row number = line in the file; the header is line 1):

| Row | Status | Email | Role | Unit | Notes (verbatim) |
|---|---|---|---|---|---|
| 2 | valid | piyushnaula.230111547@gehu.ac.in | student | btech/2023/B | "Ready" |
| 3 | valid | meera.joshi@gehu.ac.in | faculty | btech/2023/A, B | "Subject: DBMS" |
| 17 | invalid | rohit.k99@gmail.com | student | btech/2023/C | "Not a @gehu.ac.in email." |
| 41 | mismatch | snehathapa.230111566@gehu.ac.in | student | btech/2023/B | "Email says 230111566, row says 230111656. Imported and flagged." |
| 58 | duplicate | amanrawat.230111501@gehu.ac.in | student | btech/2023/B | "Same email as row 12 — skipped." |
| 90 | invalid | anita.semwal@gehu.ac.in | faculty | btech/2023/D | "Section D does not exist. Create it first." |
| 121 | valid | rakesh.bisht@gehu.ac.in | head | btech | "Head of course" |

- **Unit** = path built from course/year/section; faculty can list several sections ("A, B"); head is course-level ("btech").
- **Recent imports**: "btech-2024-roster.csv" · "12 Oct, 10:20" · "182 imported · 1 invalid · 0 duplicate" · `done` · "undo"; "faculty-cse.csv" · "2 Sep, 16:05" · "44 imported · 0 invalid · 2 duplicate" · `done` · "undo".

### 4. Actions
- **"Download template"**: CSV with the header `email,name,enrollment_id,role,course,year,section,subject` (plus example rows).
- **"Choose another file"**: file picker (.csv). Upload → server parses and validates → **dry-run preview** (this screen's state before import). API (implied) `POST /admin/roster-imports` (multipart) → `{import_id, summary, rows[]}`; `GET /admin/roster-imports/:id/rows?filter=problems`.
- **Validation rules** (from copy):
  - email domain must be `@gehu.ac.in` → invalid "Not a @gehu.ac.in email."
  - role ∈ {student, faculty, head}; admin cannot be imported.
  - faculty requires `subject` ("Teachers need subject"); suggested message "Subject is required for faculty." (not in the export).
  - the unit (course/year/section) must exist → invalid "Section D does not exist. Create it first." (conflicts with auto-creation, see contradictions).
  - duplicate email inside the file → second occurrence "Same email as row N — skipped." (counts as duplicate, not imported). Decide whether duplicates against existing users are updates (moves) rather than duplicates; "37 students were moved between sections" says existing users are updated.
  - enrollment_id ≠ ID parsed from the email → status mismatch, "Email says X, row says Y. Imported and flagged." (imported; goes to the AdminConsole ID mismatches queue; attendance gated).
  - head row with course-only unit → "Head of course".
- **"All rows" / "Only problems"** filter on the preview table (problems = invalid + duplicate + mismatch).
- **"Import 188 valid rows"** (commit): `POST /admin/roster-imports/:id/commit` → background job with progress (`GET .../status` or a socket). The button label includes the valid count.
- **Finished**: "See sections" → Org; **"Download skipped rows"** → CSV of invalid + duplicate rows with the reason column.
- **Recent imports "undo"** (link → `AdminAudit.html` in the export): **rollback of an import batch**. Requires import-batch provenance on every created or changed membership. Needs a confirmation (not designed).

### 5. States & interactions from logic.js
- State: `done` = −1 (not started).
- `notStarted` (done < 0) shows the filter bar + Import button; `started` shows the job card; `running` = started && done < 188 shows the spinner; `finished` = done ≥ 188.
- `start`: done = 0; interval 250 ms adds 17 per tick until ≥ 188, then clamps to 188 and stops (≈ 3 s).
- `jobLabel`: "Importing…" → "Import finished". Bar width = done/188.
- Summary tiles and the preview table are static.
- Needed but not shown: upload error states (wrong file type, empty file, missing or unknown header columns, file too large), a disabled Import when valid = 0, job failure state, and leaving the page during an import.

### 6. Features implied beyond the background
- **Two-phase import** (validate → preview → commit) with persisted import records and row-level results.
- **Background job queue "roster import"** with progress reporting.
- **Import outcomes**: created users (pre-provisioned roster entries before signup), **section moves** for existing students (count reported: "37 students were moved between sections"), teaching assignments from faculty rows (multi-section), head-of-course assignment, and possibly **auto-creation of sections + chat groups** ("4 new sections got a chat group automatically").
- **Skipped-rows CSV** download.
- **Import history** (file name, timestamp, imported/invalid/duplicate counts, status) with **undo/rollback**.
- **ID mismatch flagging** feeds the AdminConsole queue.
- Audit `roster.import` ("btech-2023-roster.csv · 188 imported, 2 flagged").
- **Provenance per user** ("Added by roster import · btech-2023-roster.csv" in user history).

### 7. Reusable components
- `CsvFormatCard` (columns + rules + file picker).
- `SoftStatTile`.
- `SegmentedControl`.
- `JobProgressCard` (spinner, label, n/total, bar, completion actions).
- `ValidationTable` (row number, status badge, fields, notes).
- `ImportHistoryRow`.

---

## 7. AdminAudit — "Audit log"

### 1. Route + role
- `/admin/audit` (filters in the query string: `?q=&action=&range=`).
- Role: **admin** (heads could see a course-scoped view; not designed). The unlock form is admin only.

### 2. Layout
- Admin shell, active "Audit log".
- Header: H1 **"Audit log"** (`hl` on "log"). Subtitle: "Who changed what, when, and why. Nothing here can be edited." Right: "Export CSV" (ghost).
- Filter bar (auto-fit, min 200px): search input "Search person, student ID or session"; action select; time select.
- Two columns: left log card (flex 2, min 560px); right aside (flex 1, min 320px) with 3 cards: "Unlock a final session", "Feature switches", "Data keeping".

### 3. Data shown
- **Audit entry** `{relative time, action code chip (mono), description, actor username}`:

| When | Action | Description (verbatim) | Actor |
|---|---|---|---|
| 2m ago | attendance.unlock | DBMS · 2023 B · 14 Oct — “Appeal: no smartphone” | admin.office |
| 18m ago | attendance.finalize | DBMS · 2023 B · 21 Oct — 58 present, 5 absent, 1 excused | meera.joshi |
| 20m ago | attendance.edit | 230111548 review → absent — “Shared phone confirmed” | meera.joshi |
| 21m ago | attendance.edit | 230111501 review → present — “Saw student in class” | meera.joshi |
| 1h ago | canvas.clear | DBMS meeting · 214 elements hidden, snapshot saved | meera.joshi |
| 3h ago | user.role | rakesh.bisht faculty → head (B.Tech CSE) | admin.office |
| 5h ago | user.approve | kavyarawat.240121088 → student · btech/2024/A | admin.office |
| 1d ago | roster.import | btech-2023-roster.csv · 188 imported, 2 flagged | admin.office |
| 2d ago | appeal.accept | 230111547 DAA 16 Oct absent → present | vivek.bisht |

- **Action filter options**: "All actions", "Attendance change", "Finalize / unlock", "Role change", "Roster import", "Canvas clear / restore". **Time options**: "Last 7 days" (default), "Today", "Last 30 days".
- **Unlock card**: label "Unlock a final session"; H2 "Use only with a reason."; session select options "DBMS · 2023 B · 14 Oct · final", "CN · 2023 B · 17 Oct · final" (finalized sessions only); textarea placeholder "Why? (required) e.g. accepted appeal, wrong roster"; button "Unlock & log it" (danger).
- **Feature switches** card (checkboxes, all checked): "Chat", "Meetings (video)", "Shared canvas", "GPS attendance"; footnote "Turn one part off without stopping the whole app."
- **Data keeping** card (read-only key-value): "Exact student locations" **30 days**; "Chat messages" **2 years**; "Audit log" **forever**; "Last backup" **today 03:00**; "Last restore test" **34 days ago** (amber = overdue).

### 4. Actions
- **Search / action filter / time filter** → `GET /admin/audit?q=&action=&from=&to=&cursor=` (keyset pagination; the log is append-only and grows forever).
- **"Export CSV"**: filtered export (CSV export job).
- **Unlock form submit**: `POST /attendance-sessions/:id/unlock {reason}`. The reason is **required** (the placeholder says so; the logic does not validate, so the client and server must). Suggested error: "Add a reason to unlock." (not in the export). On success, show the green banner "Unlocked. The teacher was told and must finalize again." This notifies the teacher, sets the session back to the review state, and writes the `attendance.unlock` audit entry with the reason.
- **Feature switch checkboxes**: toggle global flags (same as AdminSystem; one source of truth needed). Changes should be audit-logged.
- Data keeping: display only (edited on Policies).

### 5. States & interactions from logic.js
- State: `done` (false). `unlock(e)`: `preventDefault()`, then `done=true` shows the success banner. No validation, no reset, no confirmation.
- Recommend: disable submit while the reason is empty or the request is in flight; a confirm step ("Unlock DBMS · 2023 B · 14 Oct?"); clear the form after success; prepend the new entry to the log.

### 6. Features implied beyond the background
- **Append-only, immutable audit log** ("Nothing here can be edited"), retention "forever". Enforce at the DB level (no UPDATE/DELETE grants; optionally hash-chain).
- **Action code taxonomy** (dot notation): `attendance.unlock`, `attendance.finalize`, `attendance.edit`, `canvas.clear`, `canvas.restore` (implied by the filter), `user.role`, `user.approve`, `roster.import`, `appeal.accept`. Also implied by other screens: `user.reject`, `user.block`, `user.unblock`, `user.signout_all`, `user.section_change`, `device.remove`, `device.reset`, `idmismatch.resolve`, `org.create/rename/move/archive`, `teaching.assign/remove`, `roster.undo`, `moderation.remove/mute/kick/dismiss/unmute`, `policy.update`, `flag.toggle`, `backup.restore_test`, `appeal.reject`.
- Entries carry a **structured target** (session, user, enrollment ID) and an optional **reason**, so they can be searched by "person, student ID or session".
- **Canvas clear keeps a snapshot** ("214 elements hidden, snapshot saved"), so clear is soft and a restore exists.
- **Unlock workflow** with teacher notification and re-finalize requirement.
- **Feature flags** (4 here).
- **Retention summary** + **backup status** + **restore-test age** (staleness warning threshold, probably 30 days).
- Audit CSV export.

### 7. Reusable components
- `AuditRow` (time, action chip, description, actor).
- `FilterBar` (search + 2 selects).
- `DangerForm` (select + required textarea + danger submit + success banner).
- `FeatureSwitchList` (checkbox variant).
- `KeyValueList` with warning colour.

---

## 8. AdminModeration — "Chat moderation"

### 1. Route + role
- `/admin/moderation` (`?tab=reports|muted|handled`).
- Roles: **admin** (all groups). The subtitle says "Teachers handle their own sections; you see them all", so faculty need a section-scoped version of the same queue (probably inside chat, not designed here).

### 2. Layout
- Admin shell, active "Moderation" with live count `{{nOpen}}`.
- Header (no right actions): H1 **"Chat moderation"** (`hl` on "moderation"). Subtitle: "Reported messages from every group. Teachers handle their own sections; you see them all."
- Stat grid (4): "Open reports" **{nOpen}** (red); "Muted now" **3**, caption "in 3 groups"; "Removed · 30 d" **11**, caption "messages"; "Bad uploads blocked" **2**, caption "wrong file type".
- TabBar: "Open reports" | "Muted users" | "Handled".
- **Open reports**: a vertical stack of report cards, each with:
  - Header row: group chip, red count badge ("4 reports"), reason chip, right-aligned mono time.
  - Body (two flex columns): "Context" (message before (muted), the reported message in a bordered quote box with bold sender line, message after) and "Sender history" (white box, pre-line text).
  - Footer: "Remove message" (danger), mute-length select ("Mute 1 hour" / "Mute 1 day" / "Mute 7 days"), "Mute in this group", "Remove from group", and "Dismiss" on the right.
- **Muted users**: card list rows: name, group chip, "by {moderator} · {reason}", right "ends in …", "Unmute".
- **Handled**: card list rows: action badge, "{sender} · {group}", time ("just now · logged" for session actions).

### 3. Data shown
- **Report** `{group, count, reason, when, sender (name · enrollment), text, before, after, history}`:
  1. "B.Tech 2023 · Sec B" · "4 reports" · "spam" · "12 min ago" · "Rahul Negi · 230111548" · "Selling last year answer sheets, DM me. Pay on UPI." · before "Neha: Is the lab moved to 12?" · after "Aman: please stop posting this here" · history "2 earlier reports / Muted once (18 Oct) / Shared-phone flag this week".
  2. "Coding Club" · "2 reports" · "rude words" · "1 h ago" · "Vikas Rana · 240111402" · "[message hidden for preview — contains abuse]" · before "Kriti: contest results are out" · after "Kriti: that is not okay" · history "No earlier reports / Joined group 3 Sep".
  3. "PBL Group · NextWave" · "1 report" · "wrong file" · "3 h ago" · "Aman Rawat · 230111501" · "report-v2.exe — please run this to see the demo" · before "Piyush: share the latest report" · after "—" · history "File blocked by upload check / No earlier reports".
- **Reason enum** (seen): spam, rude words, wrong file.
- **Muted users**: Rahul Negi · "2023 · B · section" · "by Dr. Meera Joshi · spam" · "ends in 42 min"; Vikas Rana · "Coding Club" · "by Admin · rude words" · "ends in 5 days"; Aditya Joshi · "2024 · C · section" · "by Ms. Sakshi Pant · off-topic links" · "ends tomorrow".
- **Handled** static row: `removed` · "Unknown link spam · Coding Club" · "2 days ago".
- **Group types**: section group ("2023 · B · section"), club ("Coding Club"), project group ("PBL Group · NextWave").
- Derived: open count; muted-now count and distinct groups; removed messages in the last 30 days; blocked uploads.

### 4. Actions
- **"Remove message"**: soft-delete the message for everyone (tombstone); resolves all reports on it. API `POST /moderation/reports/:id/actions {action:'remove'}`.
- **Mute length + "Mute in this group"**: mute the sender in that group for 1 h / 1 day / 7 days (`{action:'mute', duration}`); the user can read but not post.
- **"Remove from group"**: kick the sender from the group (`{action:'kick'}`). Decide whether section groups allow kicking (section membership comes from the roster).
- **"Dismiss"**: close the reports with no action.
- **"Unmute"** (Muted tab): lift the mute early.
- All actions are logged ("just now · logged"). No confirmation in the export; recommend a confirm for "Remove from group".
- Tabs switch panels.

### 5. States & interactions from logic.js
- State: `tab` ('reports'), `done[]` (session-handled), `list[]` (3 reports).
- `act(r, action)`: remove the report from `list` and prepend `{action, sender, group}` to `done`. Actions: `'removed'`, `'muted'`, `'removed from group'`, `'dismissed'`.
- Badge styles per action: removed = red; muted = amber; removed from group = ink/lime; dismissed = muted white.
- `nOpen` = list.length → stat tile and sidebar badge.
- Empty state (dashed box): "No open reports" / "Anyone can report a message from the chat menu."
- Mute length select is not read by the logic (the duration must be sent with the request).
- Cards and handled rows animate in (`.pop` slide-up).

### 6. Features implied beyond the background
- **Report aggregation per message** (count of distinct reporters, latest report time) + reason categories.
- **Context capture**: one message before and after the reported one (should be captured at report time, or fetched live from the same chat, respecting deletions).
- **Content masking for abusive messages** in preview ("[message hidden for preview — contains abuse]"), with reveal on demand (implied).
- **Sender moderation history**: prior reports, prior mutes with dates, shared-phone flag, group join date. This links moderation to device flags.
- **Time-boxed mutes per group** with moderator, reason and expiry ("ends in 42 min"), plus automatic expiry (a scheduled job or a check at send time).
- **Kick from group.**
- **Moderation scoping**: faculty moderate their own sections' groups; admin sees all.
- **Upload check**: file-type blocking (`.exe`) counted as "Bad uploads blocked"; ties to the "Media check + thumbnail" job and the allowed-types policy.
- **Removed-messages metric (30 d).**
- **Handled history** (audit).

### 7. Reusable components
- `ReportCard` (context thread, quote, sender history, action bar).
- `MuteDurationSelect`.
- `MutedUserRow` (with countdown to expiry).
- `HandledRow` (action badge variants).
- `TabBar`, `StatTile`, `EmptyState` (dashed variant).

---

## 9. AdminUserDetail — single user

### 1. Route + role
- `/admin/users/:userId`.
- Role: **admin**.

### 2. Layout
- Admin shell, active "Users".
- Back link "← All users" → `AdminConsole.html` (should be `/admin/users`).
- Header row: avatar (72px square, 20px radius, lime, ink border + shadow, initials "PN") + identity block: badges `student` (muted), status (`active` lime / `blocked` red), `ID matches roster` (lime); H1 **"Piyush Naula"** (40px, no `hl`); mono "piyushnaula.230111547@gehu.ac.in · 230111547". Right: "Sign out everywhere" (ghost), Block toggle ("Block user" danger / "Unblock" ghost).
- Blocked banner (only when blocked, red): "Blocked. This person is signed out and cannot sign in, chat or join classes. Logged in the audit log."
- Grid (auto-fit, min 360px, gap 24), 4 cards:
  1. **"Role & place"**: 2-column selects Role (Student / Faculty / Head / Admin) and Section ("B.Tech · 2023 · B", "B.Tech · 2023 · A", "B.Tech · 2023 · C"); membership chips "Chat: Section B", "Chat: B.Tech CSE (read only)", "PBL Group", "Coding Club"; "Save changes" (primary); note "Changing section moves the student to the new section chat and attendance list."
  2. **"Linked devices"** with "2 of 2" at top right: device rows {name · platform, "first … · last … · used for N sessions"} + "Remove"; green banner "No shared-device flags for this student."
  3. **"Attendance"**: big numbers "82%" ("overall") and "71%" in red ("Computer Networks"); key-value "Appeals open / accepted / rejected" **1 / 1 / 1**, "Marked “review” this month" **2**; "See full record" (ghost sm → `MyAttendance.html`).
  4. **"History for this person"**: rows {relative date (70px mono), event text}.

### 3. Data shown
- **User**: name, initials, role, status (active/blocked), roster-ID match state, email, enrollment ID.
- **Placement**: role, section (options from the org tree), group memberships with type and permission ("read only" course channel).
- **Devices**: "Redmi Note 12 · Android" · "first 16 Oct · last 2h ago · used for 6 sessions"; "Chrome · Windows laptop" · "first 2 Sep · last 5d ago". Count vs limit "2 of 2". Shared-device flag state.
- **Attendance**: overall % (82%), lowest subject % below threshold (71% Computer Networks, red because < 75% low-attendance warning), appeals counts by state (open/accepted/rejected), review count this month.
- **History**: "2d ago" "Appeal accepted · DAA 16 Oct → present"; "5d ago" "New device linked · Redmi Note 12"; "1 Sep" "Account created · email OTP verified · roster match"; "20 Aug" "Added by roster import · btech-2023-roster.csv".

### 4. Actions
- **"Sign out everywhere"**: revoke all sessions/refresh tokens for the user (`POST /admin/users/:id/sessions/revoke-all`); audit. Confirmation recommended.
- **"Block user" / "Unblock"**: `POST /admin/users/:id/block {reason}` / `unblock`. Block also signs the user out, prevents sign-in, chat and joining classes, and is audit-logged (banner copy). A block reason should be captured ("shared device" is shown in the users list).
- **Role/Section selects + "Save changes"**: `PATCH /admin/users/:id {role, section_id}`. A section change moves chat membership and the attendance roster (from now on; past records stay). Audit `user.role` / `user.section_change`. Validation: role-section consistency (faculty/admin have no section; head needs a course scope, which the UI lacks).
- **Device "Remove"**: unlink a device (frees a slot); audit.
- **"See full record"**: the user's attendance history (admin view).

### 5. States & interactions from logic.js
- State: `blocked` (false).
- `toggleBlock` flips `blocked`, which switches: status badge label/style ("active" lime ↔ "blocked" red), button label ("Block user" ↔ "Unblock") and class (`btn btn-d` ↔ `btn btn-g`), and shows or hides the blocked banner.
- No confirmation; everything else is static.
- Recommend: a confirm dialog with a reason field for Block; optimistic update with rollback on error.

### 6. Features implied beyond the background
- **Session management**: list or revoke all sessions (refresh-token family revoke + socket disconnect).
- **Block state** enforced at auth, chat and attendance boundaries; forced sign-out on block.
- **Roster-match status per user** (matches / mismatch / not in roster).
- **Device registry**: model + OS/browser, first seen, last seen, sessions-used count, limit; per-device removal; shared-device flags.
- **Per-user attendance aggregates**: overall %, per-subject %, threshold colouring, appeals by status, monthly review count.
- **Per-user event history** (audit filtered by subject user, plus roster provenance).
- **Group memberships** with permissions (read-only course channel; clubs; PBL groups).
- **Section change cascades** (chat membership + attendance roster).

### 7. Reusable components
- `UserHeader` (avatar initials, badges, name, identity line, action buttons).
- `AlertBanner` (danger/success).
- `RoleSectionForm`.
- `MembershipChips`.
- `DeviceRow`.
- `BigStat`.
- `HistoryTimeline` (date column + text).

---

## 10. AdminSettings — "Policies"

### 1. Route + role
- `/admin/policies`.
- Role: **admin**.

### 2. Layout
- Admin shell, active "Policies".
- Header: H1 **"Policies"** (the whole word in `hl`). Subtitle: "The rules the whole university runs on. Changes apply to new sessions and are logged." Right: "Discard" (ghost), "Save policies" (primary).
- Grid (auto-fit, min 380px, gap 24), 6 cards in order: "Sign-in & accounts", "GPS attendance", "Meeting attendance", "ERP export (CSV)", "Data keeping & privacy", "Chat & files".

### 3. Data shown — full settings inventory (default first; options as shown)

**Sign-in & accounts**

| Label (verbatim) | Suggested key | Default | Options / range |
|---|---|---|---|
| "Allowed domain" | `auth.allowed_domain` | `gehu.ac.in` | **disabled** (read-only) |
| "Min password" | `auth.password_min_length` | 8 characters | 8 / 10 / 12 |
| "OTP valid for" | `auth.otp_ttl_minutes` | 10 minutes | 10 / 5 |
| "Wrong OTP / password tries" | `auth.lockout` (`max_attempts`, `lockout_minutes`) | "5 then wait 15 min" | 5/15, 3/30 |
| "Devices per student" | `devices.max_per_student` | 2 | 2 / 1 / 3 |
| "Stay signed in" | `auth.session_ttl_days` (refresh-token lifetime) | 30 days | 30 / 7 |
| "Student email pattern" | `auth.student_email_pattern` | `firstnamelastname.ENROLLMENT_ID@gehu.ac.in` (regex `^([a-z]+)\.(\d{6,12})@gehu\.ac\.in$`) | display + tester |
| (staff pattern, implicit) | `auth.staff_email_pattern` | `^[a-z]+\.[a-z]+@gehu\.ac\.in$` | — |

- Email tester: input (default "piyushnaula.230111547@gehu.ac.in"). Result lines:
  - match → green "✓ enrollment ID: 230111547"
  - staff → blue "• staff pattern — no ID, role from roster"
  - otherwise → red "✕ does not match — sign-in refused"
- Note: "The role always comes from the roster. The email only gives us the ID."

**GPS attendance**

| Label | Key | Default | Options |
|---|---|---|---|
| "Worst accuracy we trust" | `gps.max_accuracy_m` | **50 m** | range slider 20–100, step 5 |
| "Default radius" | `gps.default_radius_m` | 30 m | 30 / 20 / 50 |
| "Default window" | `gps.default_window_min` | 2 min | 2 / 3 / 5 |
| "Code changes every" | `gps.code_rotation_s` | 20 s | 20 / 30 |
| "Tries per student" | `gps.max_attempts` | 5 | 5 / 3 |
| "Accept the previous code too (small delay)" | `gps.accept_previous_code` | on | toggle |

- Slider helper: "Readings worse than this go to “review”, not “absent”."
- "Decision order" (display; the accuracy value is live-bound):
  1. "Session closed or not in section → rejected"
  2. "Wrong code → try again"
  3. "Phone used by another student → review"
  4. "Accuracy worse than {acc} m → review"
  5. "Inside radius → present"
  6. "Near the edge → review · else absent"

**Meeting attendance**

| Label | Key | Default | Options |
|---|---|---|---|
| "Presence check on by default" | `meeting.presence_check_default` | on | toggle |
| "Answer time" | `meeting.presence_answer_s` | 60 s | 60 / 30 / 90 |
| "Left early ok if" | `meeting.left_early_pct` | ≥ 70% | 70 / 80 |
| "Short stay under" | `meeting.short_stay_min` | 40 min | 40 / 30 |
| "Student cameras off at join" | `meeting.cameras_off_at_join` | on | toggle |
| "Default canvas mode" | `canvas.default_mode` | "Everyone draws, edit own only" | "Host only" / "Everyone full" |
| "Low attendance warning below" | `attendance.low_warning_pct` | 75% | 75 / 80 / 70 |

**ERP export (CSV)**

- Help text: "Pick the columns your ERP accepts. Order is left to right."
- Column toggles in fixed order (`erp.columns`). Default on: `enrollment_id, name, email, section, status, decided_by, reason, join_time, leave_time, total_minutes, presence_check, note`. Default off: `date`, `subject` (positioned after `section`).
- Live header preview (ink box, lime mono): default `enrollment_id,name,email,section,status,decided_by,reason,join_time,leave_time,total_minutes,presence_check,note`.
- "Date format" `erp.date_format`: `YYYY-MM-DD` (default) / `DD/MM/YYYY`.
- "Status words" `erp.status_words`: `PRESENT / ABSENT` (default) / `P / A`.

**Data keeping & privacy**

| Label | Key | Default | Options |
|---|---|---|---|
| "Exact locations" | `retention.exact_location` | "Delete after 30 days" | "Delete after appeal window" / "Delete after 7 days" |
| "Chat messages" | `retention.chat_messages` | "Keep 2 years" | "Keep 1 year" |
| "Canvas boards" | `retention.canvas_boards` | "Keep 1 semester" | "Keep 1 year" |
| "Meeting video" | `retention.meeting_video` | "Not recorded" | **disabled** (recording not supported) |
| "Ask for location only after “Mark attendance”" | `privacy.location_on_tap_only` | on | **locked** (checked + disabled) |

- Note: "Check with the university about the Digital Personal Data Protection Act, 2023 before launch."

**Chat & files**

| Label | Key | Default | Options |
|---|---|---|---|
| "Max file size" | `files.max_size_mb` | 25 MB | 25 / 50 / 10 |
| "Messages per minute" | `chat.rate_limit_per_min` | 30 | 30 / 60 |
| Allowed types (chips) | `files.allowed_types` | jpg, png, mp4, pdf, docx, pptx, zip | `exe` shown struck through in red (blocked) |
| "Default quiet hours" | `notify.default_quiet_hours` | 22:00 – 07:00 | 23:00 – 06:00 / Off |

### 4. Actions
- **Each control** edits a draft policy object.
- **"Save policies"**: `PUT /admin/policies` (versioned) → audit `policy.update` with a diff. "Changes apply to new sessions", so running sessions keep their snapshot.
- **"Discard"**: revert the draft to the saved version (confirm if dirty).
- **Email tester**: client-side regex check (could also call `POST /admin/policies/test-email` so client and server use the same parser).
- **Accuracy slider**: live-updates the big value and decision-order line 4.
- **ERP column chips**: toggle inclusion; order is fixed (no drag), and the preview updates.
- Disabled items (allowed domain, meeting video, location-on-tap) are not editable.
- Missing: dirty-state indicator, unsaved-changes guard on navigation, success toast ("Policies saved" is not in the export), validation errors (none needed for fixed selects).

### 5. States & interactions from logic.js
- State: `email` ('piyushnaula.230111547@gehu.ac.in'), `acc` (50), `on` (ERP column map as above).
- `parseText` / `parseStyle` computed from the lower-cased, trimmed email: match = green `#0b6e53`, staff = blue `#2b31b8`, no match = red `#c63b20`.
- `setAcc` from the slider (Number).
- `cols`: `order = ['enrollment_id','name','email','section','date','subject','status','decided_by','reason','join_time','leave_time','total_minutes','presence_check','note']`. Active chip = lime; inactive = white at 55% opacity. `header = order.filter(on).join(',')`.
- Discard/Save have no handlers.

### 6. Features implied beyond the background
- **Versioned global policy store** with per-session snapshot of the relevant values and an audit diff.
- **Auth policy**: password min length, OTP TTL, lockout (attempts + wait), refresh-token lifetime, configurable student and staff email patterns with server-side ID extraction.
- **Device limit** (also on AdminConsole).
- **GPS engine parameters**: accuracy threshold, default radius and window, rotating code interval, previous-code grace, attempts per student, plus the decision order (rejected / retry / review for shared phone / review for accuracy / present / edge-review / absent). "Near the edge" needs an edge-band definition (not specified).
- **Meeting defaults**: presence-check default, answer time, left-early %, short-stay min, cameras off at join (LiveKit join permission), default canvas permission mode (three modes), low-attendance warning threshold (used for red colouring and probably student warnings or notifications).
- **ERP export profile**: column selection and order, date format, status vocabulary. Must also map REVIEW/EXCUSED (missing).
- **Retention policies** run by scheduled jobs ("Delete old locations" on AdminSystem): exact locations (30 d / appeal window / 7 d), chat (2 y / 1 y), canvas (1 semester / 1 year), so a **semester calendar** concept is needed; audit forever (not editable). "Delete after appeal window" implies a configurable **appeal window** (not shown in this batch).
- **Location-on-tap privacy invariant** (hard-coded).
- **Upload policy**: max size, allow-list of extensions (+ server-side content sniffing), and **chat rate limiting** per user per minute.
- **Default quiet hours** for notifications (user-overridable presumably).
- DPDP Act compliance review (non-code).

### 7. Reusable components
- `SettingsCard` (label + fields grid).
- `LabeledSelect` (`.f`).
- `ToggleRow` (normal, disabled/locked variants).
- `RangeWithValue` (big value + slider + helper).
- `RegexTester` (input + coloured result).
- `DecisionOrderList` (`.rule` numbered).
- `ChipToggleGroup` (ERP columns) + `CodePreview` (ink box).
- `FileTypeChips` (allowed / blocked struck variant).

---

## 11. AdminSystem — "System health"

### 1. Route + role
- `/admin/system`.
- Role: **admin** (possibly a separate ops/superadmin role; not shown).

### 2. Layout
- Admin shell, active "System".
- Header: H1 **"System health"** (`hl` on "health"). Subtitle: "Is everything up during class hours? You cannot fix what you cannot see." Right: "Open Grafana" (ghost link, `href="#"`).
- KPI grid (`.svc` tiles, auto-fit, min 170px), 5 tiles:
  - "Online now" {online}, caption "socket connections"
  - "Chat · p95" {chat} ms, green "target under 300 ms"
  - "Canvas · p95" {canvas} ms, green "target under 150 ms"
  - "Attendance submit · p95" {att} ms, green "target under 500 ms"
  - "Uptime · class hours" **99.8%**, muted "this month · goal 99.5%"
- Label "Services" + grid (auto-fill, min 200px) of service tiles: pulsing status dot + name, mono detail line.
- Warning banner (amber): "Video is slow. Chat and canvas keep working — they do not depend on LiveKit."
- Two columns: **"Background jobs"** table card (flex 2, min 460px); right column (flex 1, min 300px) with "Backups" card and "Feature switches" card.

### 3. Data shown
- **KPIs**: online sockets (~4,120, formatted en-IN), chat p95 (~180 ms), canvas p95 (~96 ms), attendance submit p95 (~210 ms), with SLO targets 300/150/500 ms. Class-hours uptime 99.8% vs goal 99.5% (the target text is always green in the export; it should turn amber/red when breached).
- **Services** (dot colour: green `#0f9d77` ok, amber `#e39b0b` degraded):
  - "API copy 1": "CPU 31% · /health ok"
  - "API copy 2": "CPU 28% · /health ok"
  - "PostgreSQL": "pool 18/50 · 4 ms"
  - "Redis": "memory 41% · 1 ms"
  - "File storage": "1.8 TB used"
  - "LiveKit video" (amber tile): "slow · 22 rooms · high CPU"
  - "TURN server": "140 relayed calls"
  - "Worker": "2 copies · jobs flowing"
  - "Push (FCM + Web)": "98% delivered"
- **Background jobs** table: "Job" | "Waiting" | "Done · 1 h" | "Failed" | action:

| Job | Waiting | Done · 1 h | Failed | Action |
|---|---|---|---|---|
| Close attendance session | 18 | 126 | 0 | — |
| CSV export | 2 | 41 | 0 | — |
| Push notification | 0 | 8,412 | **23** (red) | "Retry" |
| Canvas snapshot | 5 | 660 | 0 | — |
| Media check + thumbnail | 9 | 1,204 | 2 | "See" |
| Delete old locations | 0 | 1 | 0 | — |

- **Backups**: "Last backup" today 03:00; "Size" 212 GB; "Last restore test" 34 days ago (amber).
- **Feature switches** (ON/OFF buttons): "Chat", "Meetings (video)", "Shared canvas", "GPS attendance", "Push notifications"; footnote "Turn one broken part off without stopping the whole app."

### 4. Actions
- **"Open Grafana"**: external link to the configured monitoring URL (env var `GRAFANA_URL`; hide when not set).
- **"Retry"** (failed push jobs): re-enqueue failed jobs of that queue (`POST /admin/jobs/:queue/retry-failed`).
- **"See"** (media check failures): list the failed jobs with error details (no screen designed).
- **"Run restore test"**: trigger a restore of the latest backup to a test server and verify it (`POST /admin/backups/restore-test`). The button label shows progress.
- **Feature switch buttons**: toggle the global kill-switch flag (`PUT /admin/feature-flags/:key`); audit; clients must react live (hide or disable the feature with a friendly message). Recommend a confirm before turning a feature OFF during class hours.

### 5. States & interactions from logic.js
- State: `t` (tick), `testing` (0), `flags` {Chat, 'Meetings (video)', 'Shared canvas', 'GPS attendance', 'Push notifications'}: all true.
- Interval **1500 ms**: `t += 1`; if `0 < testing < 4` then `testing += 1`.
- KPI wobble `w(base, amp, k) = round(base + amp·sin((t+k)·1.3))`: online 4120±60, chat 180±25, canvas 96±18, att 210±40. Simulates live data; the real build needs polling every ~5–15 s or a push stream.
- Restore test label: `testing==0` → "Run restore test"; 1–3 → "Restoring to test server…"; 4 → "✓ Restore test passed" (about 4.5 s). There is no failure state (one is needed: e.g. "✕ Restore test failed — see logs").
- Flag button: ON = lime "ON"; OFF = light red "OFF" with red text; `aria-pressed` reflects state.

### 6. Features implied beyond the background
- **Metrics collection**: socket connection count; p95 latencies per subsystem (chat send, canvas op, attendance submit); **class-hours uptime** (needs a class-hours calendar, e.g. Mon–Sat 08:00–18:00, and uptime probes). Under the right-size rule, consider whether Prometheus/Grafana is justified at launch or whether a simple internal metrics endpoint is enough at first.
- **Service health aggregation**: API instance health (2 replicas, CPU), Postgres pool usage and latency, Redis memory and latency, object storage usage, LiveKit (rooms, CPU, degraded state), TURN (relayed calls), worker replicas and queue flow, push delivery rate (FCM + Web Push).
- **Degradation messaging** ("Video is slow. Chat and canvas keep working — they do not depend on LiveKit."): service-dependency awareness.
- **Job queues** (names to use): `attendance.close_session`, `export.csv`, `notify.push`, `canvas.snapshot`, `media.check_thumbnail`, `retention.delete_locations`; plus implied `roster.import`, `meeting.recap_pack` (canvas PDF/PNG/SVG render + chat post), `retention.chat`, `retention.canvas`, `moderation.mute_expiry`. Per-queue waiting/done-1h/failed counters; retry-failed; failed-job inspection.
- **Backups**: nightly at 03:00 (size 212 GB), restore-test automation to a test server with result tracking and staleness warning (amber after ~30 days).
- **Feature flags / kill switches**: `chat`, `meetings_video`, `shared_canvas`, `gps_attendance`, `push_notifications` (AdminAudit shows only the first 4).
- Web Push + FCM delivery stats.

### 7. Reusable components
- `ServiceTile` (`.svc`, pulsing dot, ok/degraded variants with amber background).
- `KpiTile` with SLO target line.
- `AlertBanner` (warning).
- `JobsTable` (counts + conditional action).
- `KeyValueList` (backups) + `AsyncActionButton` (idle → running → passed/failed).
- `FeatureSwitchList` (ON/OFF button variant).

---

## Appendix — implied backend scope checklist (from this batch)

- Attendance (meeting): snapshot entity (multiple per meeting), presence prompt + responses with latency, join/leave segments, reason codes incl. RECONNECTING, EXCUSED status, guests, per-session rule snapshot, overrides with reason, finalize, unlock with reason + teacher notification, shared store with GPS.
- Recap: canvas op log with sequence numbers, replay API, PDF/PNG/SVG render, auto-post pack to section chat (`auto_post_pack` pref), meeting stats (drawers, rule-reverted changes, chat count).
- Identity: pending-signup queue, approve/reject with role + section, roles {student, faculty, head(course-scoped), admin}, block/unblock with reason, sign out everywhere, email pattern parsing (student/staff), ID mismatch queue + resolution + attendance gate.
- Devices: registry, limit, shared-device detection, reset requests, removal.
- Org: unit tree (path slugs), CRUD + move + archive, auto chat group per unit, teaching assignments (teacher, section, subject), timetable slots + rooms (radius / online).
- Roster import: upload → validate (rules above) → preview (filter problems) → commit job with progress → result (moved/created counts, auto sections?) → skipped-rows CSV → history → undo.
- Audit: immutable log, action taxonomy, structured targets, search/filter/paginate, CSV export.
- Moderation: reports (aggregated, reasons, context), remove (tombstone), mute (1 h/1 d/7 d, expiry), kick, dismiss, unmute, sender history, abuse masking, teacher-scoped queues, upload blocking stats.
- Policies: versioned store (full key list in section 10), test-email endpoint, apply to new sessions.
- System: metrics, service health, job queue stats + retry, backups + restore test, feature flags (5).
