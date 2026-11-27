> **Historical document (M11).** GPS attendance (geofence, rotating code, student phone flow, projector, room presets) and device binding were removed in M11; classroom attendance is now teacher roll call or CSV import. GPS/device content below is kept for history only — see [`07-roll-call-attendance.md`](../07-roll-call-attendance.md) for the current design.

# B: Attendance screens (GPS + code): implementation spec

Source: designer HTML export, split into `<Name>.tpl.html` / `.css` / `.logic.js`. Screens covered (12):
MobileAttendOpen, MobileAttendCode, MobileAttendPresent, MobileAttendReview, MobileAttendOut, FacultyHome, StartAttendance, LiveCode, ReviewAttendance, SessionSummary, Sessions, Appeals.

Conventions in this doc:
- Text in quotes is **verbatim user-facing copy**. Build it exactly as written (including `·`, `—`, curly quotes, `→`, `✓`, `✕`).
- `hl` = the highlighted word in an H1. It has a lime marker underline (`#ddf75b` gradient band behind the text).
- "Mock value" = the example data in the template. Anything in `{{ }}` is a dynamic hole.
- Demo-only behaviour (random simulation, the hard-coded code `482913`, the variant switchers) is marked **DEMO** and must not ship.

---

## 0. Cross-screen findings

### 0.1 Shells and navigation

**Faculty desktop shell** (FacultyHome, StartAttendance, ReviewAttendance, SessionSummary, Sessions, Appeals). It is a flex-wrap layout:
- Left `aside` (flex-basis 240px, off-white `#fffefb`, 2px ink right border). On top is the logo + "NextWave" wordmark (mono, uppercase, wide tracking), which links to FacultyHome.
- Nav items, in order:
  1. "Home" → FacultyHome
  2. "Take attendance" → StartAttendance
  3. "Sessions" → Sessions
  4. "Review" + count badge (mock `3`) → ReviewAttendance
  5. "Appeals" + count badge (mock `4`) → Appeals
  6. "My sections" → SectionReport
  7. "Announce" → ComposeAnnouncement
  8. "Meetings" → Meetings
  9. "Chat" → Chat
  10. "Reports" → Reports
  11. "Settings" → FacultySettings
- Active item: lime background, 2px ink border, 4px hard offset shadow.
- Count badge: ink pill with lime mono text. Review count = REVIEW records awaiting this teacher. Appeals count = open appeals for this teacher.
- Footer, pinned to the bottom with a top hairline: "Dr. Meera Joshi", then on FacultyHome only the email "meera.joshi@gehu.ac.in", then "faculty · CSE" (role · department), then the link "Sign out" → Main (logout).
- Inconsistencies to normalise:
  - Only FacultyHome shows the email in the footer.
  - SessionSummary marks "Review" active but **drops its count badge**.
  - On ReviewAttendance the Review badge is live (`{{ nReview }}`). On Appeals the Appeals badge is live (`{{ nOpen }}`). Elsewhere both are static.
  - Recommendation: one `<FacultyShell active=…>` component whose badges come from a single `/me/badges` query and are refreshed after mutations.
- Main area: flex 999, padding 40px 32px. Content is centred with max-width 1280px (Home, Review, Summary, Sessions) or 1120px (StartAttendance, Appeals).

**Student mobile shell** (all `MobileAttend*`). Each is a 390×844 phone frame.
- Header bar (off-white, 2px ink bottom border) with the logo + "NextWave".
- MobileAttendOpen alone has:
  - a right-aligned "Alerts · 2" link → Notifications (aria-label "Notifications"), where 2 is the unread notification count;
  - a bottom tab bar: "Home" → StudentHome, "Chat" → Chat, "Attend" (active, map-pin icon) → MobileAttendOpen, "Meet" → StudentMeetings, "Me" → Settings.
- The flow screens (Code, Present, Review, Out) hide the tab bar so the student stays in a focused flow.
- MobileAttendCode replaces the logo with a back arrow "←" (aria-label "Back").

**Projector shell** (LiveCode). Full-bleed dark page (`#15161c`) with no sidebar. Inverted logo (lime tile, ink wave).

**Role coverage:**
- Every faculty screen here is shown for the `faculty` role only.
- `head` and `admin` have no dedicated screens in this group. Two places reference admin powers:
  - "Now only an appeal or an admin can change it" (SessionSummary);
  - "columns can match the ERP format in Admin settings" (SessionSummary).
- The UNLOCKED session status (Sessions) implies an admin unlock action.

### 0.2 Recurring components

| Component | Used on | Variation |
|---|---|---|
| `Card` (off-white, 2px ink border, radius 18, 4px hard shadow) | all | padding 16–28; `overflow:hidden` when wrapping lists or tables |
| `Label` (mono 11px uppercase, 0.18em tracking, muted) | all | section captions |
| `Button` | all | variants `p` (ink bg + lime text + lime shadow), `g` (white ghost), `m` (lime + ink shadow), `d` (danger orange `#ff5b3a`, white text), `o` (outline on dark, LiveCode). Sizes: mobile 56px full-width; desktop 44px; `sm` 32px (36px on Appeals) |
| `StatusBadge` | Home, Review, Summary, Sessions, Appeals | **record**: present = lime, review = amber, absent = red-tint, excused = white/muted. **session**: open = lime + pulsing dot, review = amber, final = ink/lime, unlocked = red-tint. **appeal**: open = blue, accepted = lime, rejected = red-tint. Timetable: now = lime, online/lab = muted. Text is always the lowercase status |
| `Chip` (grey pill) | Home, Start, Review, Summary, Appeals | static facts ("Room 204", "preset 30 m", "GPS + code", "radius 30 m", "window 2 min"). On Start, chips are clickable presets: selected = lime + ink border |
| `SegmentedTabs` (inline box, active = ink bg + lime text) | Start (time window), Sessions (status), Appeals (Open/Decided), MobileAttendOut (DEMO) | ReviewAttendance uses a different "pill tab" style: active = lime + border + shadow, with a count after the label |
| `StatTile` (flat card, hairline border, big serif number, optional mono sub-line) | Home, Summary | sub-line green by default, or muted; the number can be amber or red |
| `PageHeader` (H1 serif 44–48px with `hl` word, italic serif subtitle, right-aligned action buttons) | all desktop | optional back link "← All sessions" and a badge/chip row above the H1 |
| `CountdownRing` (SVG ring, stroke-dashoffset animates 1s linear) | MobileAttendOpen (168px, ink on grey, "left" label), LiveCode (56px, lime on grey, "new code in N s") | |
| `GeoSchematic` (grid-paper box, dashed radius circle, centre dot, optional "you" dot) | MobileAttendCode (118px tall), StartAttendance (200px, circle size reacts to radius) | |
| `KeyValueGrid` (2-col `1fr auto`, mono bold values) | Present, Review(mobile), ReviewAttendance "Session numbers" | values coloured green (ok) / amber (warn) |
| `InfoNote` (white box, hairline border, 13px grey text) | all mobile | explanatory reassurance copy |
| `Banner` (amber warn / green ok) | Home "Things to notice", ReviewAttendance | |
| `AuditList` / `Timeline` | ReviewAttendance ("Your changes · audit log"), SessionSummary ("Audit trail") | the timeline has coloured dots: lime = start, ink = finalize, dashed = future/scheduled |
| `ResultHero` (116px rounded-square icon tile with a pop animation + tag pill + H1 + muted context line) | Present, Review, Out | colours by outcome: lime (present), amber `#fff5dc` (review), red-tint (bad) or white (neutral) |
| `NoteSelect` (preset reasons) | ReviewAttendance | see 0.4 |

### 0.3 Reason code → copy mapping (collected from all screens)

| Code (CSV / backend) | Student copy (mobile) | Teacher list copy (ReviewAttendance, long) | Teacher short copy (FacultyHome) | Appeal "System data" copy |
|---|---|---|---|---|
| *(none, PRESENT)* | tag "Present", H1 "You are in.", rows "Distance from teacher" "12 m of 30 m" etc. | "12 m away · ±12 m · code correct" | n/a | "Distance 22 m · inside radius" |
| `LOW_ACCURACY` | "Your location was not accurate enough." + "Accuracy" "±65 m (limit 50 m)" | "Location not accurate (65 m). Code correct." | "Location not accurate (65 m)" | "Accuracy ±65 m (limit 50 m)" |
| `SHARED_DEVICE` | *not designed* | "Same phone used by 230111551 in this session." | "Same phone used by 230111551" | n/a |
| `NEAR_BOUNDARY` | *not designed* | "Near the edge — 36 m away, radius 30 m, accuracy ±9 m." | "Near the edge (36 m, radius 30 m)" | n/a |
| `OUT_OF_RANGE` | tag "Absent · out of range", H1 "You seem far from class.", body "Your phone says you are 180 m from your teacher. The class circle is 30 m." | "Out of range — 180 m away." | n/a | n/a |
| `NO_RESPONSE` *(code name not shown in UI; proposed)* | n/a | "No response before the window closed." | n/a | "No submission from this student" / "No submission · window closed 09:03" |
| `NO_RESPONSE` + no-smartphone flag | n/a | "No response · no smartphone on file." | n/a | "No device linked to this student" |
| `MANUAL_ADD` | n/a | (audit) "Isha Dobhal added by hand · “No smartphone today”" | n/a | "Not added by hand" (negative) |
| `WRONG_CODE` (attempt-level, not a record status) | "Code is wrong. Look at the board again — {n} tries left." | count only: "Wrong-code tries" "6" | n/a | "Board code: correct on 1st try" |
| `SESSION_CLOSED` / late (attempt-level) | tag "Session closed", H1 "The 2 minutes are over.", body "This attendance closed at 09:03. Nothing was saved from your phone." | n/a | n/a | "Submission at 09:05 · after window" + "Code from earlier slot" |
| `PERMISSION_DENIED` (client-side) | tag "Location blocked", H1 "We need your location once.", facts "permission: denied" | n/a | n/a | n/a |
| `NOT_IN_SECTION` / `NOT_OPEN` (core rules) | *not designed* | n/a | n/a | n/a |

CSV `reason` values seen: `LOW_ACCURACY`, `MANUAL_ADD`, `SHARED_DEVICE`, `OUT_OF_RANGE`, `—` (system present).
CSV `decided_by` values seen: `SYSTEM`, `TEACHER`. Implied but not shown: `APPEAL`, `ADMIN`.

**Teacher note presets** (ReviewAttendance select, first option is the empty placeholder "Note…"):
- "Saw student in class"
- "No smartphone today"
- "Not in class"
- "Medical / approved leave"
- "Shared phone confirmed"

**Student appeal reasons** (seen as "Reason picked:" on Appeals; the student form lives on another screen):
- "Phone battery died"
- "GPS did not work / low accuracy"
- "Something else"
- "No smartphone that day"
- "Network problem"

### 0.4 Contradictions with the core decision rules (and between screens)

1. **A REVIEW or ABSENT result can be retried.**
   - MobileAttendReview offers "Try again (4 left)".
   - MobileAttendOut (out of range) offers "Try again (3 left)".
   - The core rules treat REVIEW / ABSENT(OUT_OF_RANGE) as decisions. Only a wrong code is explicitly retriable.
   - Backend needs a rule: re-submission allowed while open and attempts < 5; the **best** outcome wins (PRESENT > REVIEW > ABSENT) or the **latest** wins. Recommend "best wins", and never downgrade a PRESENT. Once PRESENT, further submits are rejected.
   - Every attempt, including wrong-code ones, consumes from the shared budget of 5.
2. **Finalize does not resolve REVIEW.**
   - ReviewAttendance warns "If you finalize now, they stay “Review” and count as absent until changed".
   - Appeals shows a session chip "DBMS · 15 Oct · review" on an appeal for a past (finalized) session.
   - So a locked session can still hold REVIEW records, which count as absent in percentages.
   - This conflicts with "Finalize locks" in the sense that "until changed" implies later edits. Decide: after lock, REVIEW changes only via appeal or admin. Persist `REVIEW` as a status in locked sessions.
3. **EXCUSED status** exists (Review tab and button, Summary stat, legend). The core rules only know PRESENT / REVIEW / ABSENT. Add EXCUSED, and decide whether it counts in the % denominator (recommend: excluded).
4. **Rotating code can be switched off.**
   - The StartAttendance checkbox "Rotating code" is checkable.
   - Chips read "GPS + code", which implies a GPS-only mode.
   - The rules assume the code is always on. If it is off, skip the code check, and the chip and CSV must reflect the mode.
5. **Close-early and extend.**
   - LiveCode "End now & review" closes before the window ends. "+1 min" extends it.
   - Neither is in the rules. Both need endpoints, audit events, and a scheduled close that is re-armed.
6. **Shared device: only the second student is flagged.**
   - In ReviewAttendance, Rahul Negi is REVIEW "Same phone used by 230111551", while 230111551 (Ankit Pant) is PRESENT.
   - The rule "shared device → REVIEW" is ambiguous. Recommend flagging **both** (or retro-flagging the first submitter) so a proxy can't ride on the first submit.
7. **Late submissions are stored.**
   - MobileAttendOut "closed" says "Nothing was saved from your phone".
   - Appeals evidence shows "Submission at 09:05 · after window" and "Code from earlier slot".
   - So the backend must log rejected attempts (late, wrong code, stale code slot) as evidence while not creating a record. Align the copy, e.g. "Nothing was counted from your phone".
8. **Live counts ignore ABSENT submissions.**
   - LiveCode computes Responded = present + review, and waiting = 64 − that.
   - An OUT_OF_RANGE submitter would stay in "WAITING".
   - Decide: show out-of-range as responded (recommended) or add a 4th tile.
9. **Mock number mismatches**:
   - Audit "5 non-responders → absent" vs the review list (4 "No response" + 1 out-of-range) vs "Answered in time 59".
   - SessionSummary Present 58 + Excused 1 has no audit entry for any EXCUSED change, yet the bar says "system 60 · you 4". So the excused student came from the system, which implies **approved-leave integration**, or the mock is wrong.
   - FacultyHome "oldest 2 days" vs Appeals oldest "4 days ago".
   - Use real computed values. Do not copy the mock.
10. **Appeal routing**:
    - Dr. Meera Joshi (DBMS) sees an appeal for "CN · 17 Oct".
    - MobileAttendReview's mock session is "Computer Networks · Lab 3".
    - Decide whether appeals route to the session's teacher (recommended) or the section's class coordinator.
11. **Navigation targets**:
    - "← All sessions" on Review and Summary links to FacultyHome; it should be Sessions.
    - The "Review" nav item links to one session page while its badge counts across sessions. Needs a review queue route.
    - FacultyHome "Open last →" goes to SessionSummary although the last session is in review; route by status.
12. **Pre-decision map leaks the target.** MobileAttendCode draws the teacher centre and the student's dot inside the radius **before** the server decides. Shipping the centre coordinates to the client helps GPS spoofers. Render a schematic only, without centre coords or distance, or show it only after the decision.
13. **Appeal accept is always "mark present"**. There is no Excused option, even though the Review screen has one.

---

## 1. MobileAttendOpen

### 1. Route + role
- Route: `/attend` (student home for attendance). It resolves the student's currently open session. Deep link: `/attend/:sessionId`.
- Role: **student**. **Phone-width (390px)**; mobile-first.

### 2. Layout
- Mobile shell with header (logo, "NextWave", "Alerts · 2") and the bottom tab bar, where "Attend" is active.
- Scrollable body, padding 18/16, gap 16:
  1. Status line: pulsing green dot + mono "ATTENDANCE OPEN".
  2. Centred Card:
     - label "B.Tech · 2023 · Section B" (programme · batch year · section);
     - H1 "DBMS" (serif 30px, no `hl`);
     - muted "Dr. Meera Joshi · Room 204";
     - 168px `CountdownRing` with the time remaining `{{ left }}` (mono 34px) and the label "left". There is an outer lime ring pulse animation (`ring` 1.8s).
  3. Label "3 quick taps" plus three numbered steps (numbered circles; #1 lime, the others white):
     - "Tap “Mark attendance”"
     - "Allow location this one time"
     - "Type the code from the board"
  4. InfoNote: "Location is used only to mark this attendance, while the session is open."
- Sticky footer CTA (above the tab bar): primary button "Mark attendance".

### 3. Data shown
- Session: programme "B.Tech", batch "2023", section "Section B", subject "DBMS", teacher "Dr. Meera Joshi", room "Room 204".
- Derived `left` = `m:ss` of seconds remaining (mock starts 102 s → "1:42"). `offset` = `452.4 × (1 − remaining/total)` with total = window length (mock 120 s).
- Notifications unread count (2).

### 4. Actions
- "Mark attendance" → MobileAttendCode. In the real build, the click triggers `navigator.geolocation` permission and the start of sampling (see Code screen). On permission denial → MobileAttendOut variant `blocked`.
- "Alerts · 2" → Notifications.
- Tab bar links (Home / Chat / Attend / Meet / Me).

### 5. States & interactions (logic.js)
- State `s` (seconds left). A 1 s interval decrements it. **DEMO**: it resets to 120 at 0.
- Real behaviour: compute from the server's `closes_at` minus server-synced now. At 0 → show MobileAttendOut `closed`. On `+1 min` extension (LiveCode) the countdown must update, which needs realtime push or polling of `closes_at`.
- Missing states (not designed, must build):
  - **no open session** (empty state for the Attend tab);
  - **loading**;
  - **already marked**: if the student already has a PRESENT record, go to the result screen;
  - **student not in this section**: NOT_IN_SECTION. Normally they won't see the session at all.

### 6. Features implied beyond core logic
- "Current open session for me" query (`GET /attendance/sessions/open?me`) that returns subject, section label, teacher name, room name, `opens_at`, `closes_at`, window length.
- Server time sync endpoint or header so countdowns are accurate.
- Realtime channel (SSE/WebSocket) for window extended / closed early.
- Notifications count (shared with other modules). Push notification when a session opens ("Push to students" toggle on StartAttendance).
- Privacy statement implies location is collected **only** during the open window: no background tracking, and data is purged later (see SessionSummary "Exact locations auto-deleted").

### 7. Reusable components
`MobileHeader(variant: logo|back, alerts?)`, `MobileTabBar(active)`, `CountdownRing(size=168,label="left")`, `NumberedSteps`, `InfoNote`, `PrimaryCTA`.

---

## 2. MobileAttendCode

### 1. Route + role
- `/attend/:sessionId/code`. Role **student**. **Phone-width (390px)**. No tab bar.

### 2. Layout
- Header: back "←" (→ MobileAttendOpen), bold "DBMS · Room 204", right-aligned lime timer chip "1:31" (time remaining; static in the mock).
- Body (gap 16):
  1. Card "Your location":
     - right side mono green "✓ locked";
     - `GeoSchematic` 118px: dashed lime circle (radius) around the teacher dot, a blue "you" dot with halo;
     - captions "● teacher · radius 30 m" (left) and "● you" (right, blue);
     - mono list of GPS readings:
       - "Reading 1" "±48 m" (muted)
       - "Reading 2" "±21 m" (muted)
       - "Reading 3 · used" "±12 m" (bold, green value)
  2. Form:
     - label "Code on the board" (for `#code`);
     - large code input (68px, mono 34px, wide letter-spacing, centred, placeholder "······"; focus = pale lime bg + blue ring);
     - conditional messages;
     - submit / success button.
  3. InfoNote with two lines: "**Device:** Redmi Note 12 · linked to you" and "**Time:** server time is used, not your phone clock".
  4. Centred mono link "GPS not working? See what happens →" (→ MobileAttendReview). **DEMO nav**. In production, link it to a help sheet or drop it.

### 3. Data shown
- Session: subject, room, time remaining (live `m:ss`).
- Location sampling: each reading's accuracy (±m). Which reading was "used" = best accuracy (lowest ±). Lock status "✓ locked".
- Teacher radius (30 m). **Do not send centre lat/lng to the client** (contradiction #12). Render the schematic with the student dot at a non-revealing position, or after the decision.
- Device: model name "Redmi Note 12" plus binding status "linked to you".
- Tries left (from a server-side attempt counter; starts at 5).

### 4. Actions
- Code input: `inputmode="numeric"`, `maxlength=6`, `autocomplete="one-time-code"`. On change, strip non-digits and truncate to 6. Typing clears the wrong-code error.
- "Submit" (form submit): POST `/attendance/sessions/:id/submissions` with `{code, readings:[{lat,lng,accuracy,ts}...] or best reading, device_id}`. The server decides.
  - Wrong code: show error "Code is wrong. Look at the board again — {{ triesLeft }} tries left." and the input shakes (0.35s).
  - Accepted: the button swaps to lime "✓ Sent — see result", which links to the result.
  - Production: route directly to the decision screen (Present / Review / Out) based on the server response, rather than a fixed link to Present.
- Recommended validation: disable Submit until 6 digits are entered and a location lock exists. No copy for this was designed.
- Back "←" → MobileAttendOpen.

### 5. States & interactions (logic.js)
- State: `code` (''), `wrong` (false), `ok` (false), `tries` (5).
- `submit`:
  - **DEMO** compares to `'482913'`.
  - On mismatch: `wrong=true`, `tries=max(0,tries−1)`, so the first error shows "4 tries left".
  - On match: `ok=true`.
- Visible conditions:
  - `wrong` → red error box;
  - `!wrong` → hint "The code changes every 20 seconds. Try 482913 in this demo." **Production copy: drop the "Try … in this demo." sentence**, leaving "The code changes every 20 seconds.";
  - `!ok` → "Submit";
  - `ok` → "✓ Sent — see result".
- Not designed, must build:
  - tries = 0 (lock the form; suggest "No tries left. Tell your teacher — they can mark you by hand.");
  - location still acquiring (no "✓ locked" yet);
  - session closed mid-typing (→ Out `closed`);
  - network error on submit;
  - device not linked / linked to another student (SHARED_DEVICE comes back as a REVIEW result, not an error).
- Timer chip must count down live, the same as on Open.

### 6. Features implied beyond core logic
- **Multi-reading GPS sampling**: the client takes ~3 readings and keeps the best accuracy. The server may receive all readings, for audit and "Median accuracy". Define the max sampling time.
- **Device binding registry**: a device id per student with human-readable model (UA parsing or a client-reported model), "linked to you" status, and a first-bind flow. Shared-device detection keys on this id.
- **Server-authoritative time** (explicit copy). Also the code-slot check uses server time.
- **Attempt counter** per (session, student) shared across wrong-code and location retries (max 5). Returned in every response as `tries_left`.
- Accuracy limit `MAX_ACC` = 50 m (seen on the Review screens). Should be configurable (admin).

### 7. Reusable components
`MobileHeader(back, title, timerChip)`, `GeoSchematic(compact)`, `ReadingsList`, `CodeInput(6, shake)`, `ErrorBox`, `InfoNote`.

---

## 3. MobileAttendPresent

### 1. Route + role
- `/attend/:sessionId/result` (variant PRESENT). Role **student**. **Phone-width (390px)**. No tab bar.

### 2. Layout
- Header: logo + "NextWave" only.
- Body (padding 28/16, gap 18):
  1. `ResultHero`: lime tile with a check icon (pop animation with rotate).
  2. Centred: tag pill "Present" (lime); H1 "You are **in.**" where `hl` = "in."; muted "DBMS · Room 204 · Wed 21 Oct".
  3. Card "Why you are present" with a KeyValueGrid:
     - "Distance from teacher" → "12 m of 30 m"
     - "Location accuracy" → "±12 m"
     - "Board code" → "✓ correct" (green)
     - "Device" → "linked ✓"
     - "Marked at" → "09:02:17"
  4. InfoNote: "Your teacher reviews and finalizes the list after class. You will see the final status in My attendance."
- Footer buttons: primary "See my attendance" → MyAttendance; ghost "Back to home" → StudentHome.

### 3. Data shown
- Record: status PRESENT, distance (rounded m), radius, accuracy (±m), code check result, device link status, marked-at (server time, `HH:MM:SS`).
- Session: subject, room, date formatted "Wed 21 Oct" (weekday + day + month).

### 4. Actions
- "See my attendance" → MyAttendance. "Back to home" → StudentHome.

### 5. States & interactions
- No logic (static). Data comes from the submission response or `GET /attendance/sessions/:id/my-record`.
- The status is provisional until finalize (copy says so). If the teacher later changes it, MyAttendance shows the final status.

### 6. Features implied beyond core logic
- The submission response must return the explanation payload: `distance_m`, `radius_m`, `accuracy_m`, `code_ok`, `device_linked`, `marked_at`.
- MyAttendance page (another bundle) shows the final status per session.

### 7. Reusable components
`ResultHero(variant=present)`, `StatusTag`, `KeyValueGrid`, `InfoNote`, `ButtonStack`.

---

## 4. MobileAttendReview

### 1. Route + role
- `/attend/:sessionId/result` (variant REVIEW). Role **student**. **Phone-width (390px)**.

### 2. Layout
- Header: logo only.
- Body:
  1. `ResultHero` with an amber tile (`#fff5dc`) and a clock icon.
  2. Tag "Under review" (amber); H1 "Saved. Your teacher will decide." (no `hl`); muted "Computer Networks · Lab 3 · 19 Oct".
  3. Card "The reason, in plain words":
     - bold sentence "Your location was not accurate enough.";
     - KeyValueGrid:
       - "Accuracy" → "±65 m (limit 50 m)" (amber)
       - "Board code" → "✓ correct" (green)
       - "Device" → "linked ✓"
  4. InfoNote: "This is not “absent”. Indoor GPS is often weak. Your teacher sees this reason and can mark you present. If it is still wrong after class, raise an appeal."
- Footer: primary "Try again (4 left)" → MobileAttendCode; ghost "Raise an appeal later" → MyAttendance.

### 3. Data shown
- Record: status REVIEW, reason code (here LOW_ACCURACY) → plain sentence, accuracy vs limit (`MAX_ACC` 50 m), code ok, device linked.
- Session: subject full name "Computer Networks", room "Lab 3", date "19 Oct" (no weekday here, unlike Present).
- Tries left (4) in the button label.

### 4. Actions
- "Try again ({n} left)" → back to Code (re-sample location, re-enter code). Hidden or disabled when `n=0` or the session is closed.
- "Raise an appeal later" → MyAttendance (appeals are raised from there).

### 5. States & interactions
- Static. Only the LOW_ACCURACY variant is designed. **Must add variants**:
  - `SHARED_DEVICE`. Suggest a sentence like "This phone was already used by another student in this session." Do **not** reveal the other student's ID to a student.
  - `NEAR_BOUNDARY`. Suggest "You were just outside the class circle." with "Distance" "36 m of 30 m" and "Accuracy" "±9 m".
  - These are proposals; confirm the copy with the designer.

### 6. Features implied beyond core logic
- Retry after a REVIEW outcome (contradiction #1): the resubmission can upgrade to PRESENT.
- Exposing `MAX_ACC` to the client for "(limit 50 m)".
- Appeals flow reachable from MyAttendance.

### 7. Reusable components
`ResultHero(variant=review)`, `ReasonCard(sentence, facts)`, `InfoNote`, `ButtonStack`.

---

## 5. MobileAttendOut

### 1. Route + role
- `/attend/:sessionId/result` (variants ABSENT/OUT_OF_RANGE, CLOSED, LOCATION_BLOCKED). Role **student**. **Phone-width (390px)**.

### 2. Layout
- Header: logo only.
- **DEMO**: a 3-button segmented switcher under the header ("Too far", "Closed", "No location"). Remove it in production; the server decision or client permission state picks the variant.
- Body:
  1. `ResultHero` 108px. Tile is red-tint with a red icon for "bad" variants, white with an ink icon for neutral.
  2. Tag pill (red for bad, neutral otherwise), H1 `{{ title }}`, muted "DBMS · Room 204 · 21 Oct".
  3. Card "In plain words": body sentence (15px) plus mono muted `facts` (multi-line, `pre-line`).
  4. InfoNote `{{ help }}`.
- Footer: primary `{{ mainLabel }}` → `{{ mainHref }}`; ghost "Raise an appeal later" → MyAttendance, on all variants.

### 3. Data shown (exact copy per variant)

| Variant | Tag | Title (H1) | Body | Facts | Help | Main button → |
|---|---|---|---|---|---|---|
| `range` (bad, pin-with-X icon) | "Absent · out of range" | "You seem far from class." | "Your phone says you are 180 m from your teacher. The class circle is 30 m." | "distance 180 m · accuracy ±9 m" / "board code: correct" | "In the room but phone is wrong? Move near a window and try again, or tell your teacher now. They can mark you present." | "Try again (3 left)" → Code |
| `closed` (neutral, clock icon) | "Session closed" | "The 2 minutes are over." | "This attendance closed at 09:03. Nothing was saved from your phone." | "closed 09:03:04 · server time" | "If you were in class, your teacher can still add you by hand during review, or you can appeal." | "Back to home" → StudentHome |
| `blocked` (bad, crossed-pin icon) | "Location blocked" | "We need your location once." | "Your browser blocked location. We use it only now, only for this attendance." | "permission: denied" | "Open browser settings → Site settings → Location → Allow for NextWave. No smartphone? Your teacher can mark you by hand." | "Allow and try again" → MobileAttendOpen |

Derived values:
- distance and radius (m); accuracy;
- `code_ok`;
- closed time `HH:MM` and `HH:MM:SS` (server);
- "The {N} minutes are over." where N = window length, so pluralise ("The 1 minute is over.");
- tries left.

### 4. Actions
- Main button per the table. "Try again" is hidden when tries = 0 or the session is closed.
- "Allow and try again" re-runs the permission request. Note: browsers won't re-prompt after a hard deny, so the help text covers the manual path.
- "Raise an appeal later" → MyAttendance.

### 5. States & interactions (logic.js)
- State `k ∈ {range, closed, blocked}`, default `range`. Tabs set `k` (**DEMO**).
- Style derivation: `bad` true for range and blocked → red tile, red icon stroke, red tag. `closed` → white / ink.
- Icon paths differ per variant (pin + X, clock, crossed pin).

### 6. Features implied beyond core logic
- Out-of-range result still allows retry (contradiction #1).
- "closed" variant: the server must reject late submissions with a distinct error (`SESSION_CLOSED`) that includes the `closed_at` server timestamp. It still logs the attempt (contradiction #7).
- "blocked" is client-only. Optionally log a `PERMISSION_DENIED` event so the teacher's review sees "tried but blocked" (the design does not show this).
- Teacher manual add for students without a smartphone (see ReviewAttendance).

### 7. Reusable components
`ResultHero(variant, bad)`, `ReasonCard(body, facts)`, `InfoNote`, `ButtonStack`. A single `AttendResult` component should render Present / Review / Out from one result DTO.

---

## 6. FacultyHome

### 1. Route + role
- `/faculty` (dashboard). Role **faculty** (head could reuse it). Desktop (responsive flex-wrap).

### 2. Layout
- Faculty shell. "Home" active; badges Review 3, Appeals 4. The footer includes the email.
- Header row:
  - H1 "Attendance in under a **minute.**" with `hl` = "minute.";
  - italic subtitle "Good morning, Dr. Joshi. You teach 3 classes today. You always have the final say.";
  - right: ghost "Post announcement" → ComposeAnnouncement; primary "Start attendance" → StartAttendance.
- Stat tiles (auto-fit, min 170px):
  1. "Avg time · attendance" "48 s", sub (green) "vs ~6 min roll call"
  2. "Sessions this week" "9", sub "6 GPS · 3 meeting"
  3. "Needs review" "3" (amber), sub "in 1 session"
  4. "Open appeals" "4", sub "oldest 2 days"
  5. "Below 75%" "7" (red), sub "students · my sections"
- Label "Today · from your timetable". Timetable cards (auto-fit, min 260px). Each card has time range, kind badge, serif subject, muted section line, chips, and a full-width button. The current class has a pale lime bg.
  1. "09:00 – 09:55" badge "now" (lime) · "DBMS" · "B.Tech · 2023 · Section B · 64 students" · chips "Room 204", "preset 30 m" · primary "Start attendance" → StartAttendance
  2. "11:00 – 11:55" badge "online" · "DBMS" · "B.Tech · 2023 · Section A · 61 students" · chips "meeting", "canvas: edit own" · ghost "Start meeting" → MeetingRoom
  3. "14:00 – 15:50" badge "lab" · "DBMS Lab" · "B.Tech · 2024 · Section C · 58 students" · chips "Lab 2", "preset 20 m" · ghost "Start attendance" → StartAttendance
- Two-column row (auto-fit, min 340px):
  - Card "Waiting for your decision", link "Review all →" → ReviewAttendance. List rows: "Name · enrollment" + muted short reason + amber "review" badge.
    - "Aman Rawat · 230111501" / "Location not accurate (65 m)"
    - "Rahul Negi · 230111548" / "Same phone used by 230111551"
    - "Sneha Thapa · 230111566" / "Near the edge (36 m, radius 30 m)"
  - Card "Things to notice · info only":
    - amber: "One phone marked attendance for 2 students this week (230111548, 230111551)."
    - neutral: "Room 204 readings are often weak. Try radius 35 m."
    - neutral: "4 appeals waiting for more than 1 day."
    - footnote "These are hints for you to judge — never automatic punishment."
- Card "Recent sessions", link "Open last →" → SessionSummary.
  - Table (min-width 720, horizontal scroll) with columns "When", "Section", "Mode", "Present", "Review", "Absent", "Time taken", "Status":
    - "Today 09:01" · "2023 · B" · "GPS" · 56 · **3** (amber) · 5 · "—" · badge "review"
    - "Tue 11:00" · "2023 · A" · "Meeting" · 55 · 0 · 6 · "41 s" · "final"
    - "Mon 09:00" · "2023 · B" · "GPS" · 58 · 0 · 6 · "52 s" · "final"
    - "Mon 14:00" · "2024 · C" · "GPS" · 51 · 0 · 7 · "1 m 04 s" · "final"

### 3. Data shown
- User: display name, short salutation ("Dr. Joshi"), email, role, department. Greeting by time of day ("Good morning").
- Derived counts:
  - classes today (3);
  - avg attendance duration this week (48 s), compared against a fixed "~6 min roll call" benchmark;
  - sessions this week split by mode;
  - REVIEW records awaiting this teacher and the number of sessions they span;
  - open appeals and the age of the oldest;
  - students below 75% across my sections.
- Timetable slot: start–end, kind (in-person/online/lab), "now" flag, subject, programme, batch, section, roster size, room, room preset radius. For online: meeting plus the canvas permission setting.
- Review queue items: student name, enrollment, short reason text (see 0.3).
- Insights: shared-device anomaly (weekly), room weak-signal suggestion with a recommended radius, appeal-aging.
- Recent sessions: started-at (relative), section short label, mode, P/R/A counts, time taken (shows "—" while in review), status.

### 4. Actions
- "Post announcement" → ComposeAnnouncement. "Start attendance" (header) → StartAttendance with no pre-selection, or the "now" slot pre-selected.
- Timetable "Start attendance" → StartAttendance **pre-filled with that slot's section, subject and room preset**. "Start meeting" → MeetingRoom.
- "Review all →" → review queue. Row click (not wired in the mock) → that student in the session review.
- "Open last →" → the most recent session, routed by status (contradiction #11).
- Table rows: not clickable in the mock. Recommend linking them by status like Sessions does.

### 5. States & interactions
- No logic (static).
- Needed states:
  - empty timetable ("no classes today");
  - empty review queue;
  - no insights;
  - loading skeletons for stats.

### 6. Features implied beyond core logic
- **Timetable** model: slot day/time, section, subject, room, kind (lecture/lab/online), linked meeting. Drives the "now" badge and StartAttendance pre-fill.
- **Room presets** with a default radius per room ("preset 30 m", "preset 20 m").
- **Section roster sizes**.
- **Dashboard aggregates endpoint** (`GET /faculty/dashboard`).
- **Attendance percentage per student per section/subject** with a **75% threshold** (configurable).
- **Session duration metric** ("Time taken", "Avg time · attendance"). Define it as session start → close, or → finalize? The Summary shows "Class time used 2 m 10 s" while the window was 2 min, which suggests open → close plus overhead.
- **Insights/anomaly engine** (info-only, never automatic penalties):
  - shared-device occurrences across sessions in a week;
  - per-room accuracy statistics with a suggested radius (e.g. median accuracy + margin);
  - appeal aging > 1 day.
- Meeting attendance is part of "Sessions this week" and "Recent sessions" (a unified session model across GPS and meeting modes). The "canvas: edit own" chip implies meeting whiteboard permissions (meeting bundle).

### 7. Reusable components
`FacultyShell`, `PageHeader`, `StatTile`, `TimetableCard(kind, isNow, chips, action)`, `ReviewQueueList(compact)`, `InsightList`, `SessionsTable(compact)`, `StatusBadge`.

---

## 7. StartAttendance

### 1. Route + role
- `/faculty/attendance/new` (accepts `?slot=` or `?section=&subject=&preset=` from the timetable). Role **faculty**. Desktop.

### 2. Layout
- Faculty shell, "Take attendance" active.
- Header: H1 "Start **attendance**" with `hl` = "attendance"; subtitle "Your location becomes the centre. Students tap, allow location, and type the board code."
- Stepper: (1, lime) "Class" — (2, lime) "Area & time" — (3, white, muted) "Show code".
- Two columns (flex-wrap):
  - **Left Card** (flex 2, min 480):
    1. Grid of 2:
       - "Section" select with options:
         - "B.Tech · 2023 · Section B (64)"
         - "B.Tech · 2023 · Section A (61)"
         - "B.Tech · 2024 · Section C (58)"
         - helper "Only sections you teach. Filled from today’s timetable."
       - "Subject" select: "DBMS", "DBMS Lab".
    2. "Room preset" chips:
       - "Room 204 · 30 m" (selected style)
       - "Lab 2 · 20 m"
       - "Seminar Hall · 60 m"
       - "+ Save current as preset"
       - helper "A preset saves the centre point too, so one bad phone reading does not matter."
    3. "Radius": large serif value "{{ radius }} m" on the right; range slider min 10, max 100, step 5 (aria-label "Radius in metres"); end labels "10 m" and "100 m".
    4. "Time window": segmented radiogroup (aria-label "Time window") with "1 min", "2 min", "3 min", "5 min"; helper "When time ends, students who did not respond become Absent. You can still fix anyone."
    5. Two checkbox tiles, both checked by default:
       - "**Rotating code**" with "New 6-digit code every 20 s on your screen"
       - "**Push to students**" with "Section B gets a notification now" (the section name is dynamic)
  - **Right aside** (flex 1, min 320):
    1. Card "Centre · your location" with ghost-sm "Re-check":
       - `GeoSchematic` 200px whose dashed circle diameter = `30 + radius×1.5` px (animated) and an ink centre dot with lime border;
       - top-left caption "Block C · Floor 2";
       - row "Accuracy" → "±8 m · good" (green).
    2. Card "Checks":
       - ✓ "You teach this section"
       - ✓ "Your location is accurate (±8 m)"
       - ✓ "No other session open for Section B"
       - ! (amber) "2 students have no smartphone — add them by hand in review"
    3. Primary full-width 52px "Start session · show code" → LiveCode.
    4. Centred muted "The session lives on the server. If your phone dies, it still closes on time."

### 3. Data shown
- Sections the teacher teaches, with roster counts (label format "Programme · Batch · Section X (count)"). Subjects for the chosen section.
- Room presets (name, radius, saved centre, building/floor label).
- Live teacher geolocation: accuracy, quality word ("good"), building/floor label.
- Pre-flight checks:
  - teaches section;
  - accuracy acceptable;
  - no other open session for the section;
  - count of roster students flagged "no smartphone".

### 4. Actions
- Section/Subject selects. Defaults come from the current timetable slot. Changing the section re-runs the checks and updates the "Push to students" label.
- Preset chip click: sets the radius (Room 204 → 30, Lab 2 → 20, Seminar Hall → 60). In production it also sets the **centre from the preset's saved point** instead of the live reading.
- "+ Save current as preset": no handler in the mock. Should open a small dialog (name, using the current centre + radius) and POST `/rooms/presets`. Copy not designed.
- Radius slider: 10–100, step 5. Server validation must enforce the same range.
- Time window: 1/2/3/5 min (default 2). Server should whitelist these values or a 1–5 min range.
- "Rotating code" toggle (contradiction #4) and "Push to students" toggle → request fields `code_enabled`, `notify`.
- "Re-check": re-acquire teacher geolocation (multi-reading, best accuracy).
- "Start session · show code": POST `/attendance/sessions` with `{section_id, subject_id, center:{lat,lng,accuracy} | preset_id, radius_m, window_s, code_enabled, notify}` → 201 → navigate to LiveCode `/faculty/sessions/:id/live`.
  - It should be disabled when a blocking check fails (not teacher of the section, another session already open, accuracy too poor with no preset). Error copy not designed.
  - The smartphone warning is non-blocking (amber "!").

### 5. States & interactions (logic.js)
- State `radius` (30), `win` (2).
- Preset handlers set the radius only (**DEMO**: the selected-chip highlight is static on Room 204 and doesn't follow state; it must follow the selected preset).
- `circle` style recomputed from the radius.
- `windows` maps [1,2,3,5] to "{m} min" buttons with `aria-checked`.
- Missing:
  - geolocation loading/denied state for the teacher;
  - check failure styles (red ✕ variant);
  - submit loading;
  - error toast (e.g. "another session is open").

### 6. Features implied beyond core logic
- **Teacher ↔ section ↔ subject assignments** (only own sections; subjects per section).
- **Timetable** pre-fill.
- **Room presets**: CRUD, stored centre lat/lng and radius, human label (building + floor), scoped per teacher or shared per campus (decide). Preset centre overrides a noisy live reading.
- **Building/floor label** ("Block C · Floor 2"). Needs a campus geofence / building polygon table or reverse lookup, or comes from the preset.
- **Teacher accuracy quality thresholds** (e.g. good ≤ 15 m, fair ≤ 30 m, poor > 30 m; to define). Teacher accuracy `aT` feeds the NEAR_BOUNDARY tolerance.
- **One open session per section** constraint (DB partial unique index on `section_id WHERE status='OPEN'`).
- **"No smartphone" flag per student** (student profile/device registry).
- **Push notification** to the section's students on open.
- **Server-side scheduled close** independent of the teacher client (job/timer at `closes_at`). It turns non-responders ABSENT and sets the session to REVIEW.
- Optional GPS-only mode (code disabled).

### 7. Reusable components
`FacultyShell`, `PageHeader`, `Stepper`, `Select`, `PresetChips`, `RangeSlider`, `SegmentedTabs(radiogroup)`, `CheckboxTile`, `GeoSchematic(radius reactive)`, `ChecksList(ok|warn|fail)`.

---

## 8. LiveCode

### 1. Route + role
- `/faculty/sessions/:id/live`. Role **faculty** (session owner). It is a **projector / full-screen** page, dark theme, no sidebar. Reachable from StartAttendance and from Sessions ("Show code" for OPEN sessions, on any device).

### 2. Layout
- Header row:
  - inverted logo + "NextWave", a vertical divider;
  - "DBMS · B.Tech 2023 · Section B · Room 204";
  - right: outlined pill with a pulsing lime dot "OPEN · {{ windowLeft }} left".
- Centre (flex-wrap, gap 48):
  - **Code column** (flex 2, min 560):
    - label "Type this code in NextWave" (14px);
    - giant code `{{ code }}` (mono 168px, weight 800, lime) formatted "482 913" (space after 3 digits), with a flip-in animation on change (alternates `flipA`/`flipB`);
    - 56px ring + "new code in {{ secs }} s";
    - grey copy "The code changes every 20 seconds. Sharing it on chat will not help — your location must match too."
  - **Side panel** (flex 1, max 360):
    1. Three boxes: "PRESENT" (lime box) `{{ present }}`; "REVIEW" (amber label) `{{ review }}`; "WAITING" (grey label) `{{ waiting }}`.
    2. "Responded" "{{ done }} / 64" with a progress bar (lime fill = done/64).
    3. Box "LAST ARRIVED": three names at decreasing opacity (1, .7, .45), formatted "Name · status" (e.g. "Neha Bhatt · present", "Aman Rawat · review").
    4. Buttons: lime "End now & review" (→ ReviewAttendance) and outline "+1 min".
    5. Outline full-width toggle `{{ hideLabel }}`: "Hide counts on projector" / "Show counts".
- Footer: mono grey "Code on the projector proves students can see this board — right room, right floor."

### 3. Data shown
- Session: subject, programme+batch, section, room, time left (`m:ss`), roster size (64).
- Current code: 6 digits, the slot's seconds remaining (0–20), ring offset `144.5×(1−secs/20)`.
- Live tallies: present, review, waiting (= roster − responded). The progress bar shows %.
- Feed of the latest 3 arrivals (name + status).

### 4. Actions
- "End now & review": POST `/attendance/sessions/:id/close` (close early). The server marks non-responders ABSENT and sets the session to REVIEW → navigate to ReviewAttendance. A confirmation dialog is recommended (not designed).
- "+1 min": POST `/attendance/sessions/:id/extend` `{seconds:60}` → `closes_at += 60`. Push to students' countdowns. Audit. Consider a cap on the total window.
- "Hide counts on projector" / "Show counts": client-only toggle that replaces the three numbers with "—". (The Responded bar and "Last arrived" stay visible in the mock. Consider hiding names too, for privacy on a projector.)

### 5. States & interactions (logic.js)
- State: `t` (ticks), `left` (104 s), `present` (31), `review` (2), `hide`.
- **DEMO**: a 1 s interval randomly adds arrivals (70% chance, 8% of those go to review) until 61 responded.
- Code: `slot = floor((t+6)/20)`, `secs = 20 − ((t+6) % 20)`. Slot 0 = "482913", else a pseudo-hash. **Real**: the teacher client fetches the current code from the server (`GET /sessions/:id/code` → `{code, slot_ends_at}`) or receives it via push. Never compute HMAC on the client (the secret stays on the server). Align `secs` to server slot boundaries.
- `windowLeft` from `left`. At 0 the session auto-closes server-side and the page should switch to a "Closed" state and/or redirect to Review (not designed).
- Last arrived: rotates through a fixed names list (**DEMO**). Real: a realtime event stream of new records.
- Counts show "—" when hidden.

### 6. Features implied beyond core logic
- **Realtime channel** (SSE/WebSocket) per session for tallies and arrivals. Teacher-only.
- **Code endpoint** for the projector, authenticated as the session owner. Also usable from a second device (open the code on the classroom PC while the phone was the GPS centre). This implies sessions are device-independent.
- **Close early** and **extend** endpoints plus audit events.
- Contradiction #8: where ABSENT(OUT_OF_RANGE) submissions are counted live.

### 7. Reusable components
`ProjectorHeader`, `BigCode(flip)`, `CountdownRing(56, lime)`, `TallyBox(×3)`, `ProgressBar`, `ArrivalFeed`, dark `Button` variants (`m`, `o`).

---

## 9. ReviewAttendance

### 1. Route + role
- `/faculty/sessions/:id/review`. Role **faculty** (session owner). The nav item "Review" should go to a queue (`/faculty/review`) that redirects to the single session when only one needs review. Desktop.

### 2. Layout
- Faculty shell, "Review" active with live badge `{{ nReview }}`.
- Back link "← All sessions" (mock → FacultyHome; should be Sessions).
- Header:
  - chip row: amber badge "review", chips "GPS + code", "radius 30 m", "window 2 min";
  - H1 "DBMS · Section B · **21 Oct**" with `hl` = the date;
  - subtitle "The system sorted everyone. You spend time only on the unsure ones.";
  - right: ghost "Export CSV", primary "Finalize & lock" (→ SessionSummary).
- Banner (one of two):
  - amber when nReview > 0: "{{ nReview }} students still need your decision. If you finalize now, they stay “Review” and count as absent until changed."
  - green when 0: "All clear — nothing needs your decision. You can finalize."
- Tabs (role=tablist): "Present {n}", "Needs review {n}", "Absent {n}", "Excused {n}". Default **Needs review**.
- Two columns:
  - **List Card** (flex 2): one row per student in the selected tab.
    - Line 1: bold name, mono id, status badge (lowercase), mono muted `by` ("system" / "by you").
    - Line 2: reason text.
    - Optional blue mono "note: {note}".
    - Optional red error "Pick a note first — every change needs a reason."
    - Right side:
      - note `<select>` (aria-label "Note"): "Note…" (empty), "Saw student in class", "No smartphone today", "Not in class", "Medical / approved leave", "Shared phone confirmed";
      - lime "Present" (hidden if already present);
      - ghost "Absent" (hidden if already absent);
      - ghost "Excused" (always shown).
    - Footer on the Present tab only: "+ 50 more present · showing first 6".
  - **Aside**:
    1. Card "Add a student by hand": input placeholder "Name or enrollment ID" (aria-label "Find student"); helper "For students with no smartphone or a failed GPS."
    2. Card "Session numbers":
       - "On roster" → "64"
       - "Answered in time" → "59"
       - "Median accuracy" → "±14 m"
       - "Wrong-code tries" → "6"
    3. Card "Your changes · audit log": list of "{HH:MM} · {text}". When empty: "No changes yet. Every change is saved with your note."

### 3. Data shown
- Session: status, mode ("GPS + code"), radius, window, subject, section, date.
- Records:
  - enrollment id, name, status (PRESENT / REVIEW / ABSENT / EXCUSED);
  - reason text built from the reason code + metrics (distance, radius, accuracy, other student's id for SHARED_DEVICE, "Code correct");
  - decided_by ("system" / "by you");
  - note.
- Mock rows:
  - REVIEW: Aman Rawat 230111501 "Location not accurate (65 m). Code correct."; Rahul Negi 230111548 "Same phone used by 230111551 in this session."; Sneha Thapa 230111566 "Near the edge — 36 m away, radius 30 m, accuracy ±9 m."
  - PRESENT ×6 (e.g. Piyush Naula 230111547 "12 m away · ±12 m · code correct") plus 50 hidden.
  - ABSENT: Kunal Joshi, Mohit Kandpal, Varun Adhikari "No response before the window closed."; Priya Saklani "Out of range — 180 m away."; Isha Dobhal "No response · no smartphone on file."
- Counts per tab (server-side totals, not page length).
- Session stats: roster size, answered in time, median accuracy, total wrong-code attempts.
- Audit log of this teacher's changes for this session.

### 4. Actions
- **Status change** (Present / Absent / Excused):
  - requires a note selected first. Otherwise show the row error "Pick a note first — every change needs a reason." and do nothing;
  - PATCH `/attendance/sessions/:id/records/:studentId` `{status, note}`. Server-side validation must also require a note (from the preset list; consider allowing free text later);
  - on success: status updates, `by` becomes "by you", the note shows, an audit entry is prepended as "{HH:MM} · {Name} → {status lowercase} (“{note}”)", the row moves out of the current tab, and tab counts and the nav badge update.
- Selecting a note clears that row's error.
- "Export CSV": GET `/attendance/sessions/:id/export.csv` (works before finalize too; it reflects current statuses).
- "Finalize & lock": POST `/attendance/sessions/:id/finalize` → SessionSummary.
  - No confirmation in the mock. **Add a confirmation dialog** (irreversible lock). It should mention pending REVIEW count when > 0.
  - After lock: edits disabled (409 if attempted).
- "Add a student by hand": typeahead over the session roster (name or enrollment). Picking a student should open the same note + status controls (reason code `MANUAL_ADD`). Result list, no-match and already-present UI are **not designed**.
- Tabs switch the filter. "+ 50 more present · showing first 6" implies pagination or "show all" (not interactive in the mock).

### 5. States & interactions (logic.js)
- State: `tab` ('REVIEW'), `pending` {id→note}, `err` {id→bool}, `log` [], `list` (14 records).
- `count(st)` = list matches + `extra` (PRESENT +50, **DEMO**). `nReview` drives the banner and nav badge.
- `change(id,status)`:
  - with no pending note: set `err[id]`;
  - otherwise update the record and prepend the log with the local time `HH:MM`.
- The pending note is not cleared after a change. Recommended: reset it.
- Row animation: `pop` (pale lime flash 0.3s) on render.
- Conditionals: `canPresent` = status ≠ PRESENT; `canAbsent` = status ≠ ABSENT. Excused is always shown (also on EXCUSED rows; recommend hiding it there for consistency).
- Missing:
  - loading and empty list per tab ("Nobody here");
  - save error and rollback;
  - locked/read-only mode (if opened after finalize → redirect to Summary);
  - optimistic concurrency (two devices).

### 6. Features implied beyond core logic
- **EXCUSED** status (contradiction #3).
- **Note presets** list (configurable?) and required note on every teacher change.
- **Per-session audit log** (actor, time, from→to, note).
- **Manual add** with reason `MANUAL_ADD` for roster students without a record or with ABSENT.
- **Session stats**: answered in time, **median accuracy**, **wrong-code attempt count**. All attempts (not just final records) must be stored.
- **"No smartphone on file"** flag shown in absent reasons.
- **SHARED_DEVICE reason** references the other student's enrollment id (teacher-visible only).
- **CSV export available pre-finalize**.
- Finalize with pending REVIEW allowed (contradiction #2). REVIEW counts as absent in percentages.
- Paginated record listing by status with server counts.

### 7. Reusable components
`FacultyShell`, `PageHeader(backLink, chips)`, `Banner(warn|ok)`, `PillTabs(withCounts)`, `RecordRow(reason, note, error, NoteSelect, actions)`, `StudentSearch`, `KeyValueGrid`, `AuditList(empty)`.

---

## 10. SessionSummary

### 1. Route + role
- `/faculty/sessions/:id` (the session detail when final). Role **faculty** (owner). Head/admin read-only access is likely. Desktop.

### 2. Layout
- Faculty shell, "Review" active (no count badge; inconsistency).
- Back link "← All sessions".
- Header:
  - row: ink badge with lock icon "final · locked", chip "GPS + code", mono muted "finalized 09:14 by Dr. Meera Joshi";
  - H1 "DBMS · Section B is **final.**" with `hl` = "final.";
  - subtitle "Now only an appeal or an admin can change it — and both are logged.";
  - right: ghost "Copy summary to chat", primary "Download CSV".
- Stat tiles (auto-fit, min 150):
  - "Present" "58"
  - "Absent" "5" (red)
  - "Excused" "1"
  - "Your edits" "4" with sub "all with notes"
  - "Class time used" "2 m 10 s" with green sub "roll call ~6 min"
- Card "How the 64 were decided" (right: mono "system 60 · you 4"):
  - 28px stacked bar with segments Present-by-system (lime, 85.9%), Present-by-you (ink, 4.7%), Absent (orange, 7.8%), Excused (white, rest);
  - legend: "Present by system 55", "Present by you 3", "Absent 5", "Excused 1".
- Two columns:
  - Card "CSV preview · for the ERP" (right: filename "dbms_2023B_2026-10-21.csv").
    - Mono table (min-width 820) with columns `enrollment_id`, `name`, `section`, `status`, `decided_by`, `reason`, `note`. Rows:
      - 230111501 · Aman Rawat · 2023-B · PRESENT · TEACHER · LOW_ACCURACY · Saw student in class
      - 230111523 · Neha Bhatt · 2023-B · PRESENT · SYSTEM · — · —
      - 230111536 · Isha Dobhal · 2023-B · PRESENT · TEACHER · MANUAL_ADD · No smartphone today
      - 230111547 · Piyush Naula · 2023-B · PRESENT · SYSTEM · — · —
      - 230111548 · Rahul Negi · 2023-B · ABSENT · TEACHER · SHARED_DEVICE · Shared phone confirmed
      - 230111558 · Priya Saklani · 2023-B · ABSENT · SYSTEM · OUT_OF_RANGE · —
    - Footer "64 rows · columns can match the ERP format in Admin settings".
  - Card "Audit trail" (timeline):
    - "09:01:04" "Session started · radius 30 m · 2 min" (lime dot)
    - "09:03:04" "Window closed · 5 non-responders → absent"
    - "09:09:40" "Aman Rawat → present · “Saw student in class”"
    - "09:10:12" "Rahul Negi → absent · “Shared phone confirmed”"
    - "09:11:03" "Sneha Thapa → present · “Saw student in class”"
    - "09:12:30" "Isha Dobhal added by hand · “No smartphone today”"
    - "09:14:02" **"Finalized & locked"** (ink dot, bold)
    - "20 Nov" "Exact locations auto-deleted" (dashed dot, muted; a **future scheduled** event)

### 3. Data shown
- Session: final/locked flag, mode, finalized_at, finalized_by name, subject, section.
- Derived:
  - counts by final status;
  - teacher edits count (and whether all have notes);
  - class time used (`m s`) against the roll-call benchmark;
  - decision split: system vs teacher, and present-by-system / present-by-teacher / absent / excused as % of roster;
  - CSV filename `{subject}_{batch}{section}_{YYYY-MM-DD}.csv` (lowercase subject).
- CSV rows (first 6; the preview sorts by enrollment id). `reason` keeps the **original system reason code** even when the teacher overrode it (Aman: PRESENT / TEACHER / LOW_ACCURACY).
- Audit events with second-precision timestamps, plus the scheduled purge date (= session date + 30 days).

### 4. Actions
- "Copy summary to chat": posts a summary message (counts, link) to the section/teacher chat, or copies it to the clipboard. The label suggests posting into chat, so it needs chat integration. Confirm the target (section group chat?), and since it sends a message, it needs a confirmation step.
- "Download CSV": GET `/attendance/sessions/:id/export.csv` using the admin-configured ERP column mapping.
- Back link → Sessions.

### 5. States & interactions
- No logic (static).
- Needed states:
  - unlocked by admin (badge "unlocked", with the "Finalize again" route from Sessions);
  - appeal-changed records reflected in the audit trail;
  - purge already happened (entry no longer dashed).

### 6. Features implied beyond core logic
- **Finalize metadata** (who/when). **Locked** status enforced server-side.
- **Admin override/unlock** with audit ("only an appeal or an admin can change it — and both are logged").
- **CSV export with ERP column mapping** configured in Admin settings: column names/order, status value mapping, filename pattern.
- **Location data retention**: exact coordinates auto-deleted after 30 days (scheduled purge job). Aggregates (distance, accuracy) are kept. Shown as a future audit item.
- **Audit event types**: SESSION_STARTED (radius, window), WINDOW_CLOSED (n non-responders), STATUS_CHANGED (from→to, note), MANUAL_ADD, FINALIZED, LOCATIONS_PURGED (scheduled). Implied extras: EXTENDED, CLOSED_EARLY, APPEAL_ACCEPTED/REJECTED, UNLOCKED.
- **Chat integration** for summary posting.
- **"Class time used"** metric definition (contradiction note in FacultyHome §6).
- Possible **approved-leave integration** for system-decided EXCUSED (contradiction #9).

### 7. Reusable components
`FacultyShell`, `PageHeader(lockBadge, meta)`, `StatTile`, `StackedBar + Legend`, `CsvPreviewTable`, `Timeline(dot variants)`.

---

## 11. Sessions

### 1. Route + role
- `/faculty/sessions`. Role **faculty** (own sessions). Head/admin may get a scoped variant. Desktop.

### 2. Layout
- Faculty shell, "Sessions" active.
- Header: H1 "All **sessions**" with `hl` = "sessions"; subtitle "Every attendance you took — GPS and meetings — in one list. Open from any device."; right primary "Start attendance" → StartAttendance.
- Filter grid (auto-fit, min 180):
  - full-width segmented tabs: "All", "Open", "Needs review", "Final";
  - three selects:
    - Section (aria "Section"): "All my sections", "2023 · A", "2023 · B", "2024 · C"
    - Mode: "GPS and meeting", "GPS only", "Meeting only"
    - Month: "October 2026", "September 2026"
- Bulk bar (shown when ≥1 row is selected; lime card with shadow):
  - "{{ nSel }} selected";
  - ghost-sm "Export as one CSV";
  - ghost-sm "Finalize all in review";
  - right-aligned underlined "Clear".
- Table Card (min-width 900). Columns: checkbox, "When", "Section · subject" (bold section, muted subject below), "Mode", "P / R / A", "Edits", "Status" (badge, with a pulsing dot when open), action button.
- Footer: "34 sessions this month" and "page 1 / 4".

### 3. Data shown
Mock rows:

| When | Section | Subject | Mode | P / R / A | Edits | Status | Action → |
|---|---|---|---|---|---|---|---|
| Today 09:01 | 2023 · B | DBMS | GPS + code | 56 / 3 / 5 | 0 | review | "Review" → ReviewAttendance |
| Today 11:32 | 2023 · A | DBMS | Meeting | 49 / 6 / 6 | 0 | review | "Review" |
| Today 14:00 | 2024 · C | DBMS Lab | GPS + code | 31 / 0 / — | 0 | open (dot) | "Show code" → LiveCode |
| Tue 11:00 | 2023 · A | DBMS | Meeting | 55 / 0 / 6 | 2 | final | "Open" → SessionSummary |
| Mon 09:00 | 2023 · B | DBMS | GPS + code | 58 / 0 / 6 | 4 | final | "Open" |
| Mon 14:00 | 2024 · C | DBMS Lab | GPS + code | 51 / 0 / 7 | 1 | final | "Open" |
| Fri 09:00 | 2023 · B | DBMS | GPS + code | 60 / 0 / 4 | 3 | final | "Open" |
| 14 Oct | 2023 · B | DBMS | GPS + code | 57 / 0 / 7 | 1 | unlocked | "Finalize again" → ReviewAttendance |

- Derived:
  - relative date ("Today", weekday within a week, else "14 Oct");
  - P/R/A counts (absent "—" while open);
  - edits = teacher changes count;
  - total sessions in the filter period;
  - pagination.
- Session statuses: OPEN, REVIEW, FINAL, **UNLOCKED**.
- Meeting sessions also have REVIEW counts (meeting attendance has its own review rules; meeting bundle).

### 4. Actions
- Status tabs filter. "Needs review" **also includes UNLOCKED** sessions.
- Selects filter by section / mode / month (not wired in the mock) → query params `?status=&section=&mode=&month=&page=`.
- Row checkbox toggles selection (selected row tinted pale lime). There is no select-all header checkbox (consider adding it).
- "Export as one CSV": GET/POST `/attendance/exports` `{session_ids}` → combined CSV (same columns plus a date/session column).
- "Finalize all in review": POST `/attendance/sessions/finalize-bulk` `{session_ids}`. It should only apply to REVIEW/UNLOCKED sessions in the selection, skip others, and report results. **Needs a confirmation dialog** (not designed). Same "pending REVIEW stays Review" caveat.
- "Clear" empties the selection.
- Row action per status (table above).
- "Start attendance" → StartAttendance.

### 5. States & interactions (logic.js)
- State: `tab` ('ALL'), `sel` {k→bool}.
- `shown` = filter by tab (REVIEW includes UNLOCKED). `nSel` = count of true values.
- Status → badge style and → action mapping (`go`).
- The open badge prefixes a pulsing green dot.
- Missing: empty results ("No sessions match"), loading, page navigation controls (footer text only), and bulk action progress/results toast.

### 6. Features implied beyond core logic
- **Unified session list** across GPS and meeting modes with filters, month grouping and pagination.
- **UNLOCKED** state (admin unlock → teacher must re-finalize).
- **Bulk export** (multi-session CSV) and **bulk finalize**.
- **Edits count** per session (from the audit log).
- Sessions openable from any device. LiveCode is accessible from a second device.

### 7. Reusable components
`FacultyShell`, `PageHeader`, `SegmentedTabs`, `FilterSelect`, `BulkActionBar`, `SessionsTable(selectable)`, `StatusBadge(session, dot)`, `Pagination`.

---

## 12. Appeals

### 1. Route + role
- `/faculty/appeals` (`?view=open|decided`). Role **faculty** (appeals routed to them). The student creates appeals elsewhere (MyAttendance). Desktop.

### 2. Layout
- Faculty shell, "Appeals" active with live badge `{{ nOpen }}`.
- Header: H1 "Ap**peals**". Note the odd `hl` split: only "peals" is highlighted. Reproduce as designed or confirm with the designer. Subtitle "Students say “I was there”. You see the system data next to their words, then decide."
- Segmented: "Open · {{ nOpen }}" / "Decided · {{ nDone }}".
- Stack of appeal Cards (gap 18). Each card:
  - Top row: bold name (17px), mono id, chip with session "{SUBJ} · {date} · {current status}", status badge, right-aligned muted relative time.
  - Two columns:
    - "Student says": the quote in italic serif 18px wrapped in curly quotes, then mono muted "Reason picked: {reason}".
    - White box "System data": multi-line evidence (`pre-line`).
  - If open: a row (top hairline) with input placeholder "Reply to the student (required)" (aria "Reply"), lime-sm "Accept · mark present" and danger-sm "Reject".
  - If decided: mono muted outcome text.
- Footnote: "Accepting changes a finalized record. The change and your reply go to the audit log."

### 3. Data shown

| Student | Session chip | When | Says | Reason picked | System data | Status |
|---|---|---|---|---|---|---|
| Piyush Naula 230111547 | "CN · 17 Oct · absent" | "2 days ago" | "My phone battery died at 11:28, two minutes before the code. I was in the 2nd row." | "Phone battery died" | "No submission from this student" / "Linked phone last seen 11:26" / "In the meeting chat at 11:40 from lab PC" | open |
| Aman Rawat 230111501 | "DBMS · 15 Oct · review" | "3 days ago" | "I was inside Lab 2. GPS showed 65 m because of the thick walls." | "GPS did not work / low accuracy" | "Accuracy ±65 m (limit 50 m)" / "Distance 22 m · inside radius" / "Board code: correct on 1st try" | open |
| Kunal Joshi 230111530 | "DBMS · 21 Oct · absent" | "1 hour ago" | "I came in at 09:04 after the bus was late. I sat at the back." | "Something else" | "No submission · window closed 09:03" / "Not added by hand" / "No device activity during class" | open |
| Isha Dobhal 230111536 | "DBMS · 14 Oct · absent" | "4 days ago" | "I do not have a smartphone. I gave my name to the CR." | "No smartphone that day" | "No device linked to this student" / "No submission" | open |
| Divya Bisht 230111533 | "DBMS · 8 Oct · absent" | "12 Oct" | "Network was down in Block C." | "Network problem" | "Submission at 09:05 · after window" / "Code from earlier slot" | rejected |

- Appeal: student, session (subject short code, date, the record's current status), created_at (relative, or a date when older than ~a week), free-text statement, reason category, status (open / accepted / rejected), teacher reply.
- **System evidence** assembled server-side from attempts, records, device, and other activity (see §6).

### 4. Actions
- Tab switch Open / Decided.
- Reply input: **required**. The mock does not enforce it; the build must disable the Accept/Reject buttons or show a validation error until the reply is non-empty. Error copy not designed; suggest "Write a reply first — the student will see it."
- "Accept · mark present": POST `/appeals/:id/accept` `{reply}`.
  - Sets the record to PRESENT (even on a locked session) with decided_by `APPEAL` (or TEACHER + appeal ref).
  - Writes an audit entry and notifies the student.
  - Outcome text "✓ Accepted by you · record changed to present · student notified".
- "Reject": POST `/appeals/:id/reject` `{reply}`. Notifies the student. Outcome "✕ Rejected · student notified with your reply".
- A confirmation dialog for Reject (danger) is recommended (not designed).

### 5. States & interactions (logic.js)
- State: `view` ('OPEN'), `list` (5 appeals).
- `set(k,status)` updates the status (**DEMO**: no reply captured, no validation).
- `open` = status OPEN; `done` = others. Counts drive the tab labels and nav badge.
- Badge styles: open blue, accepted lime, rejected red-tint.
- Missing: empty states ("No open appeals"), loading, error on submit.

### 6. Features implied beyond core logic
- **Appeals model**: student, record/session, reason category (5 presets), statement, status, reply, decided_by/at. Appeals are allowed on ABSENT and REVIEW records, including on finalized sessions.
- **Evidence aggregation** (non-trivial):
  - whether there was any submission, and the attempt timeline: late submission time, "Code from earlier slot" (expired slot), attempt number ("correct on 1st try");
  - accuracy vs limit, distance vs radius;
  - device link status, **device last-seen timestamp**, "No device activity during class";
  - cross-module activity: "In the meeting chat at 11:40 from lab PC" (chat/meeting presence, client type);
  - manual-add status.
  - This needs device heartbeat/last-seen tracking and access to chat/meeting activity logs. **Privacy review needed** (purpose limitation; retention aligned with the 30-day location purge).
- **Appeal routing** to the right teacher (contradiction #10). Aging metrics for FacultyHome ("oldest 2 days", "waiting for more than 1 day").
- **Notifications** to the student on decision, with the reply.
- **Audit log** entry on a finalized record ("Accepting changes a finalized record…").
- Accept only marks PRESENT. There is no EXCUSED outcome (contradiction #13).

### 7. Reusable components
`FacultyShell`, `PageHeader`, `SegmentedTabs(withCounts)`, `AppealCard(quote, evidenceBox, replyBar | outcome)`, `StatusBadge(appeal)`, `Chip`.

---

## Appendix A: Backend scope checklist (from this bundle)

- [ ] Session lifecycle:
  - OPEN → (auto-close at `closes_at` | close early) → REVIEW → FINAL (locked) → UNLOCKED (admin) → FINAL;
  - extend (+60 s);
  - one open session per section.
- [ ] Submission endpoint:
  - code (current + previous slot), multi-reading GPS, device id, server time;
  - shared attempt budget of 5 returned as `tries_left`;
  - "best outcome wins" re-submission policy;
  - logs all attempts (wrong code, stale slot, late, out-of-range).
- [ ] Decision explanation payload for the student result screens. Exposes `MAX_ACC` (50 m) and radius, never the centre coordinates.
- [ ] Record statuses PRESENT / REVIEW / ABSENT / EXCUSED. Reason codes LOW_ACCURACY, SHARED_DEVICE (flag both?), NEAR_BOUNDARY, OUT_OF_RANGE, NO_RESPONSE, MANUAL_ADD.
- [ ] Teacher edits with a required note (preset list) and audit. Manual add via roster search.
- [ ] Session stats: answered in time, median accuracy, wrong-code tries, edits count, time used, system-vs-teacher split.
- [ ] CSV export per session and bulk. Admin-configurable ERP column mapping. Filename pattern.
- [ ] Bulk finalize.
- [ ] Appeals with reason presets, required reply, accept → PRESENT on a locked record, notifications, evidence aggregation (device last-seen, chat/meeting activity).
- [ ] Timetable, teacher-section-subject assignments, roster sizes, "no smartphone" student flag, device registry (model name, binding).
- [ ] Room presets (centre, radius, building/floor label), "save current as preset". Per-room accuracy stats → radius suggestion.
- [ ] Teacher location accuracy quality thresholds.
- [ ] Realtime: student countdown updates; teacher live tallies + arrival feed; projector code fetch.
- [ ] Push notification on session open. Notification badge counts.
- [ ] Dashboard aggregates: avg time, sessions/week by mode, review count, appeals and oldest age, students below 75%. Insights (shared device weekly, weak rooms, aging appeals).
- [ ] Location retention: purge exact coordinates after 30 days (scheduled job). Shown in the audit trail.
- [ ] Chat integration: "Copy summary to chat".
- [ ] Optional: approved-leave integration (system EXCUSED); GPS-only mode (code disabled).
