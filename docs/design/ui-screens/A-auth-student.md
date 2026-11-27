> **Historical document (M11).** GPS attendance (geofence, rotating code, student phone flow, projector, room presets) and device binding were removed in M11; classroom attendance is now teacher roll call or CSV import. GPS/device content below is kept for history only — see [`07-roll-call-attendance.md`](../07-roll-call-attendance.md) for the current design.

# UI Screen Spec A — Auth, Onboarding & Student screens

Source: designer export, extracted to `<Name>.tpl.html / .css / .logic.js`.
Screens covered (11): Main, Signup, AccessStates, Onboarding, StudentHome, Chat, ChatActions, Announcements, Notifications, Settings, MyAttendance.

Conventions in this doc:
- Text in "double quotes" is exact user-facing copy and must be reproduced verbatim (including `·`, `→`, `✓`, curly quotes and em dashes).
- `hl` = the highlighter-marker span (lime band behind text) used for one word of each H1.
- "Mock" values are examples from the design; the backend must supply the real value.
- Links in the export (`X.html`) are mapped to proposed routes; screens outside this file (FacultyHome, Reports, AdminConsole, StudentMeetings, PresenceCheck, MobileAttendOpen) are specified in other `ui-screens/*.md` files.
- None of these 11 screens is a phone-width (390px) frame. Main, Signup and Onboarding are narrow centered cards (max-width 448 / 480 / 520 px) that must work on phones; the attendance-marking phone screen (`MobileAttendOpen`) is linked from here but specified elsewhere.

---

## Cross-screen findings

### Design tokens (describe, do not copy CSS)
- Page background warm off-white `#f4f2ea`; "paper" surfaces `#fffefb`; ink `#15161c`; lime accent `#ddf75b` (light lime `#f1fcc0` for selected rows / OTP focus); sand `#ebe8dc` (placeholder media, ChatActions page bg).
- Text: body ink, secondary `#3f3e39`, muted `#6f6c62`.
- Semantic: danger text `#c63b20`, danger fill `#ff5b3a`, danger bg `#fff0ec`/`#ffe4dc`; warning text `#8a5a00`, warning bg `#fff5dc`, border `#f3d48a`/`#d9a63a`; success text `#0b6e53`, success bg `#e3f6ef`, border `#a9e1cd`, live-dot green `#0f9d77`; info/blue `#3d44f0` (focus ring, unread dot), blue badge text `#2b31b8` on `#eef0ff`.
- Fonts: Fraunces (serif display: h1–h3, big numbers, italic subtitles `.disp`), Inter (body), JetBrains Mono (labels, buttons, chips, badges, timestamps, IDs).
- Visual style: neo-brutalist — 2px ink borders, hard offset shadows (4px 4px 0 ink on cards; 6–8px on dialogs; lime offset shadow on primary buttons), 12–22px radii. Focus-visible: 2px `#3d44f0` outline, inputs get a 3px blue glow.
- Motion: `pop` (fade + 6–8px rise, .25–.3s) on step changes and new chat messages; `pulse` on live dots; `flash` (shadow grows 4→7px, 2.4s loop) on the "Attendance open" banner; `lift` (−2px on hover) on clickable cards/chips; buttons nudge 1px on `:active`.

### Student sidebar nav (identical on StudentHome, Chat, Announcements, Notifications, Settings, MyAttendance)
Left `aside`, flex-basis 240px, paper bg, 2px right border; wraps above main on narrow screens (flex-wrap, main flex `999 1 560px`).
1. Logo (wave mark SVG + "NextWave", mono uppercase) → `/` (student home)
2. "Home" → `/home`
3. "Chat" + count badge (mock **7** = total unread messages) → `/chat`
4. "Announcements" + count badge (mock **2** = unread / action-needed notices) → `/announcements`
5. "My attendance" → `/attendance/me`
6. "Meetings" → `/meetings` (StudentMeetings, other spec)
7. "Notifications" (no count badge in any screen) → `/notifications`
8. "Settings" → `/settings`
- Footer block (pinned bottom, top border): name "Piyush Naula"; on StudentHome only, also email "piyushnaula.230111547@gehu.ac.in" (mono, ellipsis); roster line "student · B.Tech · 2023 · B" (role · program · batch · section); "Sign out" link → logout then `/login`.
- Active item style: lime bg, 2px ink border, 4px hard shadow (`.nav.on`).
- Faculty / Head / Admin nav lists are NOT present in these 11 screens; Main's "Preview as" chips only reveal their landing pages: Faculty → FacultyHome, Head → Reports, Admin → AdminConsole (see other spec files).

### Roles
- Roles named on Main: "student, faculty, head" plus Admin in "Preview as". Role "comes from the university roster — not from your email". Roster also supplies enrollment ID, program/course, batch year, section.
- Faculty-only actions are hinted on student screens: chat moderators ("mod" badge), "Mute in group", "Remove from group", host invite to a restricted class, accept/reject appeals, manual marking.

### Recurring components (full list in each screen's §7)
`AppShell/SidebarNav`, `PageHeader` (48px Fraunces H1 with one `hl` word + 18px italic Fraunces subtitle + right-aligned action buttons), `Card` (hard shadow) / `SoftCard` (1px light border, no shadow), `StatTile`, `Badge` (b-ok, b-warn, b-bad, b-mute, b-ink, b-blue), `Tag` (AccessStates: default lime / bad / warn), `Chip`, `CountPill`, `SegmentedControl` (radio/tab group; selected = ink bg + lime text), `ProgressBar` (normal lime fill, danger red fill), `DataTable` (mono uppercase headers, row dividers, horizontal scroll with min-width 640px), `ListRow`, `Callout` (neutral white / success green / danger red), `Button` (btn-p primary ink, btn-g ghost white, btn-m lime "must act", btn-d danger red, btn-sm 32px), `Input/Select/Textarea` (44px, 2px border), `ToggleRow` (label + checkbox), `Stepper` (numbered circles; reached = lime fill; current label = ink, others muted), `OTPInput` (6 boxes), `Avatar` (initials square; lime when highlighted), `LiveDot`, `FileChip` (badge + filename [+ size]), `Dialog` (`.dlg`), `ContextMenu`, `DefinitionList` (130px label column), `BrandHeader` (logo + "NextWave" + "GEHU" chip).

### Contradictions / data-consistency issues found (resolve before build)
1. **"Attend next 3" is mathematically wrong.** CN 17/24 = 70.8%. Attending 3 → 20/27 = 74.1% (still < 75%). Correct answer is 4 (21/28 = 75%). Copy appears on StudentHome callout, MyAttendance subject card and Notifications. Backend must compute `classes_needed = ceil((0.75·total − present) / 0.25)`; UI copy should be templated, not hardcoded.
2. **"can miss 0" is wrong for Software Engg.** 19/24 = 79.2%; missing one → 19/25 = 76% (still ≥ 75%), missing two → 73%. So "can miss 1". Compute `can_miss = floor(present/0.75 − total)`.
3. **Record mismatch Home vs MyAttendance.** StudentHome "Recent attendance decisions" has "20 Oct · DBMS · GPS + code · Inside 30 m · code correct"; MyAttendance has no 20 Oct DBMS record but has "21 Oct 09:02 · DBMS · GPS · 12 m from teacher · code ok". Mode label also differs ("GPS + code" vs "GPS"), OS reason differs ("In call 52 of 55 min · answered check" vs "52 of 55 min · said “I’m here”"), CN 17 Oct reason differs ("Did not respond in time" vs "No response before window closed"), status label differs ("under review" vs "review"). Both tables must render from the same `AttendanceRecord.reason` source; pick one wording set.
4. **Subject names differ.** Home: "Design & Analysis of Algorithms", "Software Engineering"; MyAttendance: "Algorithms (DAA)", "Software Engg."; Today list: "Algorithms (DAA)". Need `Subject.name` + `Subject.short_name`.
5. **Unread chat count.** Stat "Unread messages 7 · in 3 chats" but only 2 chats show counts (4 + 3 = 7). Either 2 chats or a third chat count is missing.
6. **Attendance window copy.** Banner "closes in 1:42" (live countdown), notification "Closes in 2 minutes", Onboarding "Attendance is open for only 2 minutes". Window length must be a server-side session property (default 2 min), not hardcoded copy.
7. **Notification preference sets differ.** Onboarding has 4 toggles ("Attendance opens", "New announcements", "Class starts / “Are you here?”", "Chat messages"); Settings has 5 with different labels ("Attendance opens for my section", "New announcements", "Meeting starts / presence check", "Chat messages", "Low attendance warning (below 75%)"). Same 5 preference keys should back both; Onboarding simply omits low-attendance (default on).
8. **Section-chat name.** "B.Tech 2023 · Sec B" (chat list), "B.Tech 2023 · Section B" (chat header, StudentHome), composer placeholder "Message Section B". Need `name` + `short_name`.
9. **Course naming.** Onboarding "B.Tech CSE · 2023"; elsewhere "B.Tech · 2023 · B" (no branch). Roster should store program (B.Tech), branch (CSE), batch (2023), section (B); display formats vary.
10. **Device state.** Onboarding says "1 of 2 after linking"; Settings and AccessStates show "2 of 2 used". Fine as different moments, but AccessStates' device-limit card lists the Redmi as an existing device while Settings marks the Redmi as "this device" — the "this device" badge must be derived from the current device fingerprint/session, not stored.
11. **"Forgot password?" link** on Main points to Signup.html, which opens in "Create account" mode by default. Route must open reset mode directly (`/reset-password` or `/signup?mode=reset`).
12. **Missing copy the build will need** (not designed): wrong password / unknown account on sign-in, password-confirm mismatch, password-strength failure ("8+ characters with a number" only stated as a hint), wrong/expired OTP, OTP lockout message, device-remove confirmation, "Sign out everywhere" confirmation, Mark-all-read feedback, empty states for every list (no chats, no announcements, no notifications, no appeals, no records), loading and error states. None of the 11 logic files contain loading/error/empty handling.
13. **Main "Preview as" chips** (Student/Faculty/Head/Admin/First login) are a prototype navigation aid, not a production feature — hide behind a dev/demo flag.
14. **StudentHome sidebar shows email**, others don't — choose one (recommend always show, ellipsized).
15. **Sign-up "Not in the roster" path** says the account "waits for admin approval", while AccessStates "Pending approval" says the email "is not in the admin roster yet" — both consistent; but Onboarding "Something is wrong" links to AccessStates generically, with no specific "dispute roster data" state designed.

---

## 1. Main (Sign in)

### 1. Route + role
- `/login` (also `/` when signed out). Public (unauthenticated). All roles sign in here.
- Narrow centered card, max-width 448px, full-height grid center, 40px/16px padding. Phone-friendly; not a 390px frame.

### 2. Layout
- No sidebar. `BrandHeader`: logo SVG (34px) + "NextWave" (mono, uppercase, wide tracking) + right-aligned chip "GEHU".
- Card (padding 28px):
  - H1 (32px): "Welcome **back.**" — `hl` on "back."
  - Subtitle: "Sign in with your university email and password."
  - Form (vertical, gap 16px):
    - Label "University email"; email input, placeholder "piyushnaula.230111547@gehu.ac.in", autocomplete email, required.
    - Helper under email (one of):
      - default: "Only @gehu.ac.in accounts can sign in." (12px muted, domain in mono)
      - error: "Only @gehu.ac.in emails can sign in." (13px bold red)
    - Label row: "Password" + right link "Forgot password?" (mono 12px bold).
    - Password input, placeholder "••••••••", autocomplete current-password, required.
    - Checkbox "Keep me signed in on this device".
    - Primary full-width button "Sign in".
  - Neutral callout: "Your role (student, faculty, head) comes from the university roster — not from your email."
- Below card: "New here? **Create an account** · **Access problems**".
- "Preview as" row (label + chips): "Student", "Faculty", "Head", "Admin", "First login" (dev-only, see contradiction 13).

### 3. Data shown
- None from server before login. Constant: allowed domain `@gehu.ac.in`.

### 4. Actions
| Control | Behaviour |
|---|---|
| Email input | On change: update value, clear error (`tried=false`). |
| "Sign in" (submit) | Client: if email non-empty and does not end with `@gehu.ac.in` (trimmed, lowercased) → show "Only @gehu.ac.in emails can sign in." and stop. Otherwise `POST /auth/login {email, password, remember_device}`. On success route by account state: onboarding not completed → `/onboarding`; pending approval → `/access/pending`; enrollment mismatch → `/access/mismatch`; device limit reached → `/access/device-limit`; else role home (student `/home`, faculty FacultyHome, head Reports, admin AdminConsole). Server must enforce the same domain rule (non-GEHU → `/access/not-gehu` with the attempted email). |
| "Keep me signed in on this device" | Longer-lived refresh token / persistent session for this device; default unchecked. |
| "Forgot password?" | → `/reset-password` (Signup in reset mode). |
| "Create an account" | → `/signup`. |
| "Access problems" | → `/access` (AccessStates overview). |
| Preview chips | Student → `/home`, Faculty → FacultyHome, Head → Reports, Admin → AdminConsole, First login → `/onboarding`. Dev only. |

### 5. States & interactions (logic.js)
- State: `email` (string), `tried` (bool).
- `badDomain = tried && email.length>0 && !email.endsWith('@gehu.ac.in')`; `okDomain = !badDomain` (the helper and error are mutually exclusive).
- Submit only sets `tried=true` in the mock; no password check, no loading state. Build must add: loading on submit (disable button), invalid-credential error, rate-limit error, network error (copy not designed — see contradiction 12).

### 6. Features implied beyond a basic app
- Domain-restricted authentication (`@gehu.ac.in`), enforced server-side.
- Role resolution from the university roster, not from email or user choice.
- Remember-me / per-device persistent sessions (ties into linked devices).
- Post-login routing by account state (onboarding, pending approval, mismatch, device limit).
- Login rate limiting / lockout (implied by OTP lockout policy elsewhere).

### 7. Reusable components
`BrandHeader` (logo + wordmark + "GEHU" chip), `Card`, `Input` with `FieldHelper`/`FieldError`, `Checkbox`, `Button` primary full-width, `Callout` neutral, `Chip` (with `lift`).

---

## 2. Signup (Create account / Reset password)

### 1. Route + role
- `/signup` (create mode) and `/reset-password` (reset mode) — same component with a mode tab. Public.
- Centered card, max-width 480px.

### 2. Layout
- `BrandHeader` (same as Main).
- Mode segmented control (role=tablist, aria-label "Mode"): "Create account" | "Reset password". Selected = ink bg, lime text.
- Stepper: "1 Details" — "2 Email OTP" — "3 Done" (circles; reached steps lime-filled; current step label ink, others muted).
- Card (`pop` animation) with one of three steps:

**Step 1 — Details**
- H1: create → "Join **NextWave.**"; reset → "Reset your **password.**" (`hl` on second part).
- Subtitle: create → "Use your university email. We will send a code to prove it is yours."; reset → "Enter your university email and a new password. We will send a code to confirm."
- Form:
  - (create only) "Full name", placeholder "Piyush Naula", required, autocomplete name.
  - "University email", placeholder "piyushnaula.230111547@gehu.ac.in", required.
    - Error: "This is not a @gehu.ac.in email."
    - Success hint (green mono): "✓ enrollment ID read: {enroll}" (mock 230111547).
  - Password label: create → "Password"; reset → "New password". Placeholder "At least 8 characters", `minlength=8`. Hint: "Use 8+ characters with a number. Never share it with anyone."
  - "Confirm password".
  - Primary full-width: "Send OTP to my email".

**Step 2 — Email OTP**
- H1: "Check your **inbox.**"
- "We sent a 6-digit code to" + mono box with the email (fallback mock "piyushnaula.230111547@gehu.ac.in").
- Label "One-time code"; 6 single-digit numeric boxes (grid of 6; aria-labels "Digit 1"…"Digit 6"; mock prefilled 4,8,2,0,_,_).
- Row: "Code expires in 10 min" (left, muted) | resend link (right): "Resend code" → after click "Sent again ✓".
- Primary full-width: create → "Verify & create account"; reset → "Verify & save password".
- Ghost full-width: "Change email".
- Footnote: "No email? Check spam. After 5 wrong codes, wait 15 minutes."

**Step 3 — Done**
- Tag (lime): create → "Account created"; reset → "Password changed".
- H1: create → "You are in, Piyush." (first name from roster/full name); reset → "All set."
- Text: create → "Your email is verified and your account is ready. Sign in with your email and password."; reset → "Your new password works now. We signed you out on your other devices."
- (create only) definition grid (130px label col): "Roster match" → "✓ found" (green); "Role" → "Student"; "Section" → "B.Tech · 2023 · B".
- Primary full-width link: "Go to sign in" → `/login`.

- Below card: "Already have an account? **Sign in**" and "Not in the roster? Your account waits for **admin approval**." (link → `/access/pending`).

### 3. Data shown
- Parsed enrollment ID from email: regex `\.(\d{6,12})@gehu\.ac\.in$` (digits after the last dot in the local part). Mock "230111547".
- After verification (create): `roster_match` (found / not found), `role` ("Student"), `section_label` ("B.Tech · 2023 · B"), `first_name` ("Piyush").
- OTP: length 6, TTL 10 min, max 5 wrong attempts, lockout 15 min.

### 4. Actions
| Control | Behaviour |
|---|---|
| Mode tab "Create account" / "Reset password" | Switch mode and reset to step 1. |
| Email input | Update; clear error. Live-parse enrollment ID → show "✓ enrollment ID read: …". |
| "Send OTP to my email" | Client: if email non-empty and not `@gehu.ac.in` → "This is not a @gehu.ac.in email." Else (create) `POST /auth/signup/start {full_name, email, password}` / (reset) `POST /auth/password-reset/start {email, new_password}` → server validates password (≥8 chars incl. a number), confirm match, emails 6-digit OTP; go to step 2. Note: for reset, avoid account enumeration (respond the same whether the email exists). |
| OTP boxes | Numeric, 1 char each; auto-advance / paste-all expected. |
| "Resend code" | `POST /auth/otp/resend` → label changes to "Sent again ✓". Needs server cooldown. |
| "Verify & create account" / "Verify & save password" | `POST /auth/signup/verify {email, code}` or `/auth/password-reset/verify` → step 3. On create: server checks roster → found: account active with roster role/section; not found: account created in "pending approval" state. On reset: revoke all other sessions/refresh tokens. Errors: wrong code, expired, locked (copy not designed). |
| "Change email" | Back to step 1 (keep entered values). |
| "Go to sign in" / "Sign in" | → `/login`. |
| "admin approval" | → `/access/pending`. |

### 5. States & interactions (logic.js)
- State: `mode` ('create'|'reset'), `step` (1|2|3), `email`, `tried`, `resent`.
- `badDomain = tried && e && !okDomain`; `idHint = regex matched`.
- `sendOtp`: blocks only on non-empty bad domain; otherwise step=2, `resent=false`.
- `resend`: `resent=true` (label swap). `verify`: step=3. `back`: step=1.
- Mode switch resets step to 1.
- Stepper style: circle lime if `step >= n`; label ink if `step === n` else muted.
- No loading/error states in the mock.

### 6. Features implied beyond a basic app
- Email-OTP verification for signup AND for password reset (6 digits, 10-min expiry, resend, 5-attempt lockout for 15 min).
- Enrollment-ID extraction from the email local part, cross-checked against the roster (feeds the "mismatch" access state).
- Roster lookup on signup → auto role + section assignment; not-found → pending admin-approval queue.
- Password reset revokes sessions on all other devices.
- Full name is collected at signup but roster name is authoritative (Onboarding/Settings show roster name).
- Transactional email service (OTP, approval notification).

### 7. Reusable components
`BrandHeader`, `SegmentedControl` (tabs), `Stepper` (3 steps), `OTPInput` (6 boxes, 56px tall, lime-light focus), `Tag` (lime), `DefinitionList`, `Button` primary / ghost, `Input` with error/success helper.

---

## 3. AccessStates (blocked-access pages)

### 1. Route + role
- Design shows six cards on one gallery page; build as individual routes, each rendered as one `.big` card:
  - `/access/not-gehu`, `/access/pending`, `/access/mismatch`, `/access/device-limit`, `/access/section-restricted` (or rendered in place when joining a meeting), and the app-wide 404 page.
  - `/access` may show the gallery/help overview (linked from Main "Access problems").
- Public / partially authenticated users of any role (device-limit and section-restricted mostly students).
- Gallery: max-width 1280px; grid `repeat(auto-fill, minmax(340px, 1fr))`, gap 28px.

### 2. Layout
- Back link: "← Back to sign in" → `/login`.
- H1 (48px): "When access is **blocked.**"; italic subtitle: "Only verified GEHU members get in. Each page says why, in plain words, and what to do next."
- Each card (`.big`: 22px radius, 6px shadow, padding 28px, vertical gap 12px) begins with small brand row (26px logo + "NextWave"), then a `Tag`, H2 (28px), body, a mono "dest" box, buttons.

**Card A — Not a GEHU account**
- Tag (bad): "Not a GEHU account"
- H2: "Only university accounts can sign in."
- "You tried to sign in with:" + dest box "rahul.negi1999@gmail.com"
- Small: "Use your @gehu.ac.in university email. People outside the university cannot join, even with a link."
- Button primary "Try another account" → `/login`.

**Card B — Pending approval**
- Tag (default lime): "Pending approval"
- H2: "You are almost in."
- "Your email is real, but it is not in the admin roster yet. An admin must approve it first."
- Dest: "kavyarawat.240121088@gehu.ac.in"
- Bullets: "Request sent to the Admin Office · 21 Oct, 09:12"; "You will get an email when it is approved"
- Buttons ghost: "Check again" (re-fetch status), "Sign out".

**Card C — Enrollment mismatch**
- Tag (warn): "Check needed"
- H2: "Your enrollment ID does not match."
- Grid (130px | 1fr): "From your email" → "230111547"; "From the roster" → "230111574" (red).
- "We flagged this for the admin. Chat and announcements work now. Attendance opens after the admin fixes it."
- Primary "Continue to NextWave" → `/home`.

**Card D — Device limit**
- Tag (bad): "2 of 2 devices used"
- H2: "This device cannot be linked."
- "Each student can link 2 devices. This stops one phone marking attendance for many people."
- Device rows (dest boxes, space-between): "Redmi Note 12 · Android" — "2h ago"; "Chrome · Windows laptop" — "5d ago".
- Buttons: primary "Remove a device" → `/settings#devices`; ghost "Cancel" → `/login` (or back).

**Card E — Section restricted**
- Tag (bad): "Not allowed in"
- H2: "This class is for another section."
- "“DBMS · Normalization” is open only to:" + dest "B.Tech · 2023 · Section A"
- Small: "You are in Section B. If you should be in this class, ask the host to invite you."
- Ghost "Back to my meetings" → `/meetings`.

**Card F — 404**
- Tag (lime): "404"
- H2: "This page does not exist."
- "The link may be old, or the meeting has ended."
- Text link "Back to home" → role home.

### 3. Data shown
- Not-GEHU: `attempted_email`.
- Pending: `email`, `request_sent_to` ("Admin Office"), `requested_at` ("21 Oct, 09:12").
- Mismatch: `email_enrollment_id` (230111547), `roster_enrollment_id` (230111574), flag status.
- Device limit: `max_devices` (2), `used` (2), devices[] {`label` ("Redmi Note 12 · Android"), `last_seen_relative` ("2h ago")}.
- Section restricted: `meeting.title` ("DBMS · Normalization"), `meeting.allowed_audience_label` ("B.Tech · 2023 · Section A"), `user.section` ("Section B").

### 4. Actions
| Control | Behaviour |
|---|---|
| "← Back to sign in", "Try another account" | → `/login` (clear any partial session). |
| "Check again" | `GET /me/account-status`; if approved → continue to onboarding/home; else stay. |
| "Sign out" | `POST /auth/logout` → `/login`. |
| "Continue to NextWave" | → `/home` with restricted capabilities (attendance disabled). |
| "Remove a device" | → Settings Linked devices. After removing, retry linking. |
| "Cancel" | → `/login`. |
| "Back to my meetings" | → `/meetings`. |
| "Back to home" | → role home. |

### 5. States & interactions (logic.js)
- Static (`renderVals` returns `{}`). No timers or modals.

### 6. Features implied beyond a basic app
- Account lifecycle state machine: `pending_approval` → `active`; `flagged_mismatch` (partial access); blocked.
- Admin approval queue for non-roster GEHU emails, with timestamp and "Admin Office" as handler, plus approval email.
- Automatic mismatch detection (email enrollment ID vs roster) that raises an admin flag and **gates capabilities per feature** (chat + announcements allowed, attendance blocked) — needs a capability/permission check, not just role.
- Device-binding limit (2 per student) enforced at link time, with last-seen per device.
- Meeting/class audience restriction by section, with **host invite override** for individual students.
- Distinguishing "meeting has ended" vs nonexistent link (404 copy covers both).

### 7. Reusable components
`StateCard` (`.big`: brand row + Tag + H2 + body + dest + actions), `Tag` (lime / bad / warn), `DestBox` (mono value box, optionally two-column), `DefinitionList`, `Button` primary/ghost, `PageHeader`.

---

## 4. Onboarding (First login)

### 1. Route + role
- `/onboarding`. Shown once after first successful sign-in (mock is a student). Centered card max-width 520px.

### 2. Layout
- Brand row with chip "first login" (instead of "GEHU").
- Stepper: "1 Your details" — "2 This device" — "3 Alerts".
- Card (`pop`):

**Step 1 — Your details**
- H1: "Is this **you?**"; muted "We found you in the university roster."
- Definition box (120px | 1fr, 2px border): "Name" → "Piyush Naula"; "Enrollment ID" → "230111547 ✓ matches email" (green suffix); "Role" → "Student"; "Course" → "B.Tech CSE · 2023"; "Section" → "B".
- Small: "You were added to the Section B chat automatically."
- Buttons: primary (flex 1) "Yes, this is me" → step 2; ghost "Something is wrong" → `/access` (report roster problem).

**Step 2 — This device**
- H1: "Link this **device**"; muted "Attendance works only from your linked devices. You can link 2."
- Box with phone icon + label "Name it" + input (default "My Redmi phone").
- Progress bar (50% lime) + "1 of 2 after linking".
- "Why? One phone should not mark attendance for many students. You can remove devices later in Settings."
- Buttons: ghost "Back"; primary (flex 1) "Link this device".

**Step 3 — Alerts**
- H1: "Don’t miss **attendance.**"; muted "Attendance is open for only 2 minutes. Turn on alerts so you know."
- Toggle rows (all checked): "Attendance opens"; "New announcements"; "Class starts / “Are you here?”"; "Chat messages".
- Neutral callout: "Location: we ask only when you tap “Mark attendance”. Never in the background."
- Buttons: ghost "Back"; primary (flex 1) "Allow alerts & finish" → `/home`.
- Footer: "Takes under a minute. You only do this once."

### 3. Data shown
- RosterEntry: name, enrollment_id, enrollment_matches_email (bool), role, course ("B.Tech CSE"), batch (2023), section ("B").
- Auto-joined chat: section chat name ("Section B").
- Devices: current count and max (derived "1 of 2 after linking" = (current+1) of max; bar width = that ratio).
- Suggested device name (from user-agent: "My Redmi phone").

### 4. Actions
| Control | Behaviour |
|---|---|
| "Yes, this is me" | `POST /me/onboarding/confirm-roster` → step 2. |
| "Something is wrong" | → access/help page; should create a roster-dispute flag for admin (`POST /me/roster-dispute`). |
| Device name input | Free text (validate length). |
| "Link this device" | `POST /me/devices {name, fingerprint/platform}`. If limit reached → `/access/device-limit`. → step 3. |
| "Back" | Previous step. |
| Alert toggles | Local until finish. |
| "Allow alerts & finish" | Request browser/OS push permission; register push subscription (`POST /me/push-subscriptions`); save prefs (`PUT /me/notification-preferences`); mark onboarding complete; → `/home`. |

### 5. States & interactions (logic.js)
- State: `step` (1..3). `next` = min(3, step+1); `back` = max(1, step−1). Stepper styling as in Signup.
- Note: in the mock, "Allow alerts & finish" is a plain link; no permission prompt or error handling.

### 6. Features implied beyond a basic app
- `onboarding_completed` flag per user; first-login routing.
- Auto-enrollment into the section group chat from roster data.
- Device registration with user-named devices, device fingerprinting, 2-device cap.
- Web Push (and/or mobile push) subscription management.
- Per-user notification preferences set at onboarding.
- Location permission is requested just-in-time only (privacy rule, affects the attendance client).
- Roster dispute flow.

### 7. Reusable components
`BrandHeader` (chip variant "first login"), `Stepper`, `DefinitionList` (boxed), `ProgressBar` (thick 12px, bordered), `ToggleRow`, `Callout` neutral, `Button` primary/ghost, `Input`.

---

## 5. StudentHome (Student dashboard)

### 1. Route + role
- `/home` (student). Student only. Desktop layout with sidebar; main max-width 1280px, padding 40px/32px.

### 2. Layout
- Sidebar: Student nav, **Home active**; Chat count 7; Announcements count 2; footer shows name, email, roster line, "Sign out".
- Page header: H1 "Your campus, in one **wave.**"; italic subtitle "Good morning, Piyush. B.Tech · 2023 · Section B — classes, messages and attendance." (greeting by time of day + first name + section label).
- Header actions: ghost "My meetings" → `/meetings`; primary "Join live class" → PresenceCheck (live online class).
- **Attendance-open banner** (lime, 2px border, flashing shadow, role=region aria-label "Open attendance"): live dot; "ATTENDANCE OPEN"; "DBMS · Dr. Meera Joshi · Room 204"; "closes in 1:42" (countdown); right primary small "Mark attendance" → `/attendance/mark/:sessionId` (MobileAttendOpen). Only shown when a session is open for the student's section.
- Controls row:
  - Segmented radiogroup "Period": "This week" (selected) | "This month" | "Semester".
  - Live indicator pill (aria-live polite): dot + "LIVE" + "· last: new notice from HOD Office".
- **Stat tiles** grid `repeat(auto-fit, minmax(170px, 1fr))`, gap 16px:
  1. "Overall attendance" — "82%" — sub (green) "▲ 2% this month"
  2. "Classes this week" — "18" — sub (muted) "14 present · 1 review"
  3. "Unread messages" — "7" — "in 3 chats"
  4. "Must acknowledge" — "1" (red number) — "exam date notice"
  5. "Open appeals" — "1" — "waiting for teacher"
- Grid `repeat(auto-fit, minmax(340px, 1fr))`, gap 24px:
  - Card "Attendance by subject" (right: "75% needed"): rows name + "present/total · %" + bar:
    - "Database Management (DBMS)" 26/29 · 90%
    - "Operating Systems" 24/28 · 86%
    - "Design & Analysis of Algorithms" 21/26 · 81%
    - "Software Engineering" 19/24 · 79%
    - "Computer Networks" 17/24 · 71% (red text, red bar)
    - Danger callout: "Computer Networks is below 75%. Attend the next 3 classes to get back above it." (see contradiction 1)
  - Card "Today · Wed 21 Oct": timetable rows (time | subject + "room/mode · teacher" | status):
    - 09:00 "DBMS" — "Room 204 · Dr. Meera Joshi" — badge b-ok "open now"
    - 10:00 "Operating Systems" — "Online · Prof. Arjun Rawat" — ghost small button "Join" → PresenceCheck
    - 11:30 "Computer Networks Lab" — "Lab 3 · Ms. Sakshi Pant" — badge b-mute "later"
    - 14:00 "Algorithms (DAA)" — "Room 311 · Dr. Vivek Bisht" — b-mute "later"
- Grid `repeat(auto-fit, minmax(340px, 1fr))`:
  - Card "Latest announcements" (link "All →" → `/announcements`); rows: badges + audience label + title + "sender · relative time":
    - b-bad "important" + b-ink "must acknowledge" + "B.Tech · 2023" — "Mid-semester exams start 3 November" — "HOD Office · 2h ago"
    - b-mute "normal" + "Section B" — "DBMS assignment 3 uploaded — due Friday" — "Dr. Meera Joshi · 5h ago"
    - b-mute "normal" + "GEHU" — "Library open till 10 PM during exams" — "Admin Office · yesterday"
  - Card "Recent chats" (link "Open chat →" → `/chat`); rows: avatar + name + last-message preview + count or receipt:
    - "B" (lime avatar) "B.Tech 2023 · Section B" — "Neha: Is the lab moved to 12?" — count 4
    - "MJ" "Dr. Meera Joshi" — "You: Thank you ma'am, sent." — "read"
    - "PG" "PBL Group · NextWave" — "Aman sent a file · report-v2.pdf" — count 3
- Full-width card "Recent attendance decisions" (link "Full record →" → `/attendance/me`); table (min-width 640, h-scroll) columns "Date | Subject | Mode | Status | Why":
  - 20 Oct · DBMS · GPS + code · b-ok "present" · "Inside 30 m · code correct"
  - 20 Oct · Operating Systems · Meeting · b-ok "present" · "In call 52 of 55 min · answered check"
  - 19 Oct · Computer Networks · GPS + code · b-warn "under review" · "Location not accurate (65 m)"
  - 17 Oct · Computer Networks · GPS + code · b-bad "absent" · "Did not respond in time · **appeal sent**" (link → `/attendance/me`)

### 3. Data shown
- **User**: first_name, full name, email, role, program, batch, section; greeting depends on local time.
- **OpenAttendanceSession** (0..n for the student): subject short name, teacher name, room, `closes_at` (client countdown m:ss), session id.
- **Live feed**: latest realtime event text ("new notice from HOD Office").
- **Stats (period-scoped by toggle)**: overall % (derived present/total), trend delta vs previous month ("▲ 2% this month"), classes in period (18) with present count (14) and under-review count (1); unread messages total (7) and chats with unread (3); must-acknowledge count (1) + title hint of first ("exam date notice"); open appeals count (1) + state text "waiting for teacher".
- **SubjectAttendance[]**: subject name, present, total, percent (rounded), below-threshold flag, threshold (75%, institution setting), `classes_needed` to recover (derived).
- **TimetableEntry[] today**: start time, subject, location (room / "Online" / lab), teacher, status (`open now` = attendance open; `Join` = online meeting live/joinable; `later` = future). Date label "Wed 21 Oct".
- **Announcement[]** (latest 3): priority (important/normal), must_acknowledge, audience label, title, sender display name, created_at relative.
- **ChatSummary[]** (latest 3): avatar initials/colour, name, last message preview with sender prefix ("Neha:", "You:", "Aman sent a file · report-v2.pdf"), unread count or own-message receipt state ("read").
- **AttendanceRecord[]** (latest 4): date, subject, mode ("GPS + code" / "Meeting"), status (present / under review / absent), reason text, appeal state link.

### 4. Actions
| Control | Behaviour |
|---|---|
| "My meetings" | → `/meetings`. |
| "Join live class" | → PresenceCheck for the currently live online class (disable/hide when none). |
| "Mark attendance" (banner) | → attendance marking flow for that session (phone screen). |
| Period toggle | Re-query stats for week / month / semester (`GET /me/dashboard?period=`). |
| Today "Join" | → PresenceCheck for that meeting. |
| "All →" / announcement rows | → `/announcements` (row → that announcement). |
| "Open chat →" / chat rows | → `/chat` (row → `/chat/:conversationId`). |
| "Full record →" / "appeal sent" | → `/attendance/me`. |

### 5. States & interactions (logic.js)
- Static. Implied runtime behaviour: banner countdown ticks each second and the banner disappears at 0; LIVE pill updates via realtime channel; period toggle is a radiogroup (aria-checked).
- Empty states not designed: no open attendance (hide banner), no classes today, no announcements, no chats, no decisions.

### 6. Features implied beyond a basic app
- Realtime push channel (WebSocket/SSE) for: attendance-open events, new notices, chat unread counts, live feed text.
- Timetable / class schedule per section with room, mode (in-person / online / lab), teacher.
- Attendance sessions with short open windows and server `closes_at`.
- Two attendance modes: GPS + code (distance radius e.g. 30 m, GPS accuracy check, session code) and Meeting (minutes in call vs duration + presence check answered).
- Attendance status set: present / under review / absent / excused; review triggered by low GPS accuracy.
- Threshold (75%) and recovery calculations; month-over-month trend.
- Must-acknowledge announcements with per-user ack state.
- Appeals with states (open → accepted/rejected).
- Aggregated unread counts across conversations.

### 7. Reusable components
`SidebarNav`, `PageHeader` with actions, `AttendanceOpenBanner` (flashing, countdown), `SegmentedControl` (radiogroup), `LivePill`, `StatTile` (label / big number / sub — sub colour green for positive, muted otherwise, number red for urgent), `SubjectBarRow` (danger variant), `Callout` danger, `TimetableRow` (with badge or Join button), `AnnouncementRow` (badges + audience + title + meta), `ChatRow` (avatar + preview + CountPill or receipt), `DataTable`, `Badge` (b-ok, b-warn, b-bad, b-mute, b-ink).

---

## 6. Chat

### 1. Route + role
- `/chat` and `/chat/:conversationId`. All roles (student shown). Sidebar + full-height 3-column chat card (height 852px in mock; should fill viewport).

### 2. Layout
- Sidebar: Student nav, **Chat active** (count 7). Footer: name, roster line, Sign out (no email).
- Main padding 24px; one card with three columns:

**Column 1 — Conversation list (300px)**
- H1 (30px) "Chat" + primary small "+ New" → New chat dialog (ChatActions).
- Search input, placeholder "Search people or groups" (aria "Search chats").
- Tabs: "All" (selected) | "Direct" | "Groups" | "Sections".
- Scrolling list grouped by headers:
  - "Section groups": [selected] "B.Tech 2023 · Sec B" (lime "B" avatar) — "Neha: Is the lab moved to 12?" — count 4; "B.Tech CSE · All years" ("CS") — "Read only · announcements".
  - "Groups": "PBL Group · NextWave" ("PG") — "Aman: report-v2.pdf" — count 3; "Coding Club" ("CC") — "Contest on Sunday 7 PM".
  - "Direct": "Dr. Meera Joshi" ("MJ") — "You: Thank you ma'am, sent." — "✓✓"; "Aman Rawat" ("AR") + green online dot — "typing…"; "Neha Bhatt" ("NB") — "ok see you in lab".
- Selected conversation: white bg, 2px border, 3px shadow.

**Column 2 — Thread**
- Header: avatar "B"; title "B.Tech 2023 · Section B"; mono meta "64 members · 18 online · section chat (auto-created)"; badge b-mute "section"; ghost small "Search" (aria "Search in chat").
- Success banner: "Back online · 3 missed messages synced in order."
- Messages area (scroll): day separator "Today", then messages:
  - Others: left aligned, name above first of consecutive messages from same sender, paper bubble with ink shadow, corner radius 14/14/14/4, max-width 70%, time below.
  - Mine: right aligned, ink bubble with lime shadow, radius 14/14/4/14, time + status right aligned; status "read" shown green bold.
  - System: centered dashed mono pill (e.g. "Dr. Meera Joshi muted Rahul Negi for 1 hour · spam in group").
  - Image attachment: 260×150 placeholder "[ image · lab-timetable.jpg ]" above text.
  - File attachment: chip with b-ink "pdf" + "DBMS-unit3-notes.pdf" + "2.4 MB".
- Composer (form): ghost square attach button (paperclip, aria "Attach file"); input placeholder "Message Section B" (aria "Message"); primary "Send".
- Hint under composer: "Images, videos and files up to 25 MB · Messages wait in an outbox if the network drops".

**Column 3 — Details (260px)**
- "About": "Made when Section B was created. Members come from the roster."
- "Teachers": avatar + "Dr. Meera Joshi" + b-ink "mod"; "Prof. Arjun Rawat" + b-ink "mod".
- "Shared media": 3-thumbnail grid + "12 files · 34 images".
- "Safety": ghost small "Mute notifications"; ghost small link "Report a message" → report dialog; note "Teachers can mute a member in this group. Reports go to the teachers and the admin."

### 3. Data shown
- **Conversation**: id, type (section / group / direct / broadcast-read-only), name, short name, avatar initials + highlight colour, last message preview (with sender first name or "You:"), unread count, own-last-message receipt (✓✓), read_only flag ("Read only · announcements"), member count (64), online count (18), auto_created flag + origin ("section chat (auto-created)"), about text, moderators (teachers with "mod"), shared media counts (files 12, images 34) + thumbnails.
- **Presence**: online dot for direct contacts, typing indicator ("typing…").
- **Message**: id, sender (name), text, time (HH:MM), kind (normal / system), attachment {type image|file|video, filename, size, mime badge "pdf"}, mine flag, delivery status for my messages (sending / sent / delivered / read).
- **Sync state**: count of missed messages synced after reconnect (3).
- Mock thread (in order): Neha Bhatt 08:41 "Good morning! Is the CN lab moved to 12 today?"; Aman Rawat 08:43 image + "Yes, this is the new lab timetable."; system "Dr. Meera Joshi muted Rahul Negi for 1 hour · spam in group"; Dr. Meera Joshi 08:50 file + "Unit 3 notes for tomorrow. Please read before class."; mine 08:52 "Thank you ma’am. Will the quiz cover joins too?" (read); Dr. Meera Joshi 08:53 "Yes — inner and outer joins only."; Neha Bhatt 09:01 "Is the lab moved to 12?".

### 4. Actions
| Control | Behaviour |
|---|---|
| "+ New" | Open New chat dialog (`/chat/new`). |
| Search chats | Filter list / `GET /conversations?q=`. |
| Tabs All/Direct/Groups/Sections | Filter by conversation type. |
| Conversation row | Open thread; mark as read (`POST /conversations/:id/read`). |
| Header "Search" | Search within conversation (`GET /conversations/:id/messages?q=`). |
| Attach | File picker; images, videos, files ≤ 25 MB; upload then send message with attachment. |
| Message input | Controlled draft. |
| "Send" | Ignore if trimmed text empty. Optimistic append with status "sending…", then server ack → "sent", delivery → "delivered", read → "read". If offline: queue in outbox, flush in order on reconnect. |
| Long-press / right-click on a message | Opens message menu (see ChatActions). |
| "Mute notifications" | Mute this conversation for me (duration options not designed here). |
| "Report a message" | Open report dialog. |
| Read-only conversation | Composer disabled/hidden for students (copy not designed). |

### 5. States & interactions (logic.js)
- State: `draft`, `list` (messages), id counter.
- Derived per message: `normal = !system`; `showName = !mine && !system && prev.from !== from`; status label map: sending → "· sending…", sent → "· ✓ sent", delivered → "· ✓✓ delivered", read → "· ✓✓ read" (only for mine); meta colour green bold when read.
- `send`: preventDefault; trim; if empty return; append `{mine, text, time: HH:MM now, status:'sending'}`; timers: 600 ms → sent, 1400 ms → delivered, 3200 ms → read (simulates server events).
- New messages animate with `pop`.
- Banner "Back online · 3 missed messages synced in order." shown after reconnect.

### 6. Features implied beyond a basic app
- Conversation types: auto-created **section chats** with roster-synced membership; **read-only broadcast channels** ("B.Tech CSE · All years"); user-created groups; direct messages.
- Per-message delivery + read receipts, including group read counts ("read by 41").
- Presence (online count, online dot) and typing indicators.
- Offline outbox with ordered resync and "missed messages synced" banner.
- Attachments: images/videos/files up to 25 MB, file size display, image preview, shared-media gallery and counts per conversation (object storage + virus/type checks).
- Moderator role per conversation (teachers = mods); moderator mute of a member with duration and reason, posted as a system message.
- Per-user conversation mute; reports routed to section teachers + admin.
- In-conversation message search and conversation search.
- Unread counts per conversation and total (nav badge).

### 7. Reusable components
`SidebarNav`, `ConversationListItem` (`.conv`, selected variant), `Avatar` (36px; 28px small; lime highlight), `CountPill`, `Tabs` (small segmented), `MessageBubble` (mine / theirs / system; image & file attachment slots; meta line with status), `DaySeparator`, `Composer`, `Callout` success (reconnect banner), `Badge` b-mute / b-ink, `FileChip`, `LiveDot`, `Button` small ghost.

---

## 7. ChatActions (dialogs: New chat, Report, Message menu)

### 1. Route + role
- Design page `ChatActions` is a gallery of three overlays used from `/chat`. Build as modals: `/chat/new` (New chat), report dialog (from message menu or Safety panel), context menu on messages. All roles; teacher-only menu items noted.
- Gallery page: sand background, max-width 1220px, flex-wrap row of dialogs (flex `1 1 380px`, menu `0 1 260px`).

### 2. Layout
- Back link "← Back to chat" → `/chat`; H1 (40px) "Chat **actions**".

**Dialog — New chat** (role=dialog, `.dlg`)
- H2 "New chat" + segmented "Direct" | "Group" (mock default Group).
- Search input placeholder "Search by name or enrollment ID" (aria "Search people"); hint "Only GEHU members show here."
- (Group mode) Label "Group name", input (mock "PBL Group · NextWave"); selected-member chips (lime, mono): "You", "Aman Rawat", "Neha Bhatt".
- People list rows: avatar initials + name + mono meta + right mark (Group: "✓" if picked / "+" otherwise; Direct: "→"). Picked rows: 2px border + light-lime bg.
  - AR "Aman Rawat" — "230111501 · 2023 B"
  - NB "Neha Bhatt" — "230111523 · 2023 B"
  - RR "Ritika Rana" — "230111560 · 2023 B"
  - MJ "Dr. Meera Joshi" — "faculty · CSE"
  - KT "Kriti Tiwari" — "230111608 · 2023 A"
- Footer: "Cancel" (→ close), primary: Group → "Create group"; Direct → "Start chat".

**Dialog — Report a message**
- H2 "Report a message".
- Quoted message box: "Rahul Negi · Section B" / "Selling last year answer sheets, DM me. Pay on UPI."
- Label "What is wrong?" + single-select reason buttons (selected = lime + shadow):
  - "Spam or selling" (key spam, default), "Rude or hurtful words" (abuse), "Cheating / exam leak" (cheat), "Harmful file or link" (file), "Something else" (other).
- "More details (optional)" textarea (2 rows).
- Checkbox "Also hide this person’s messages for me".
- Footer: "Cancel", danger "Send report".
- Success view (`pop`, centered): lime check tile; H2 "Report sent."; "The section teachers and the admin will check it. The sender is not told who reported."; button "Close".

**Message menu (long-press / right-click)**
- Label "Message menu (long-press / right-click)"; preview of my bubble "Thank you ma’am. Will the quiz cover joins too?".
- Menu items: "Reply", "Copy text", "Message info · ✓✓ read by 41", "Delete for me", "Report" (red).
- Note: "Teachers also see “Mute in group” and “Remove from group”."

### 3. Data shown
- **People search result**: id, initials, full name, meta = students "enrollment_id · batch section" (e.g. "230111501 · 2023 B"); faculty "faculty · department" ("faculty · CSE"). Cross-section and faculty both searchable.
- **Group draft**: name, members (always includes "You").
- **Reported message**: sender name, sender section, text, message id.
- **Report reasons**: fixed enum list above.
- **Message info**: read-by count (41) (and presumably per-member list).

### 4. Actions
| Control | Behaviour |
|---|---|
| Direct/Group toggle | Switch mode; label of primary button changes. |
| Search people | `GET /users/search?q=` (name or enrollment ID; GEHU members only; active accounts). |
| Person row (Group) | Toggle selection; chips update. |
| Person row (Direct) | Select person (mock toggles too); "Start chat" → open or create DM (`POST /conversations {type:'direct', member_id}`; return existing if present). |
| "Create group" | `POST /conversations {type:'group', name, member_ids}` → open it. Validate name non-empty, ≥1 other member. |
| "Cancel" | Close dialog → `/chat`. |
| Reason buttons | Single select (default "Spam or selling"). |
| "Send report" | `POST /reports {message_id, reason, details?, hide_sender_for_me}` → success view. If checkbox checked, also create per-user hide/block of the sender. |
| "Close" (success) | Reset dialog. |
| "Reply" | Quote-reply to message (reply_to_id). |
| "Copy text" | Clipboard. |
| "Message info · ✓✓ read by N" | Show read/delivered recipients list. |
| "Delete for me" | Hide message for current user only (`DELETE /messages/:id?scope=me`). Recommend confirm. |
| "Report" | Opens report dialog. |
| Teacher: "Mute in group" | Moderator mutes the sender in that conversation for a duration with a reason → system message. |
| Teacher: "Remove from group" | Remove member (non-roster groups; section chats are roster-driven). |

### 5. States & interactions (logic.js)
- State: `mode` ('group' default), `picked` ({aman:true, neha:true}), `reason` ('spam'), `sent` (false).
- `chosen = ['You', ...picked names]`; `createLabel` = "Create group" / "Start chat"; row mark = group ? (picked ? "✓" : "+") : "→".
- `send` → `sent=true` (shows success); `reset` → `sent=false`.
- No validation, loading or error states in mock.

### 6. Features implied beyond a basic app
- Directory search across the university (name + enrollment ID), excluding non-GEHU and pending accounts.
- Ad-hoc group creation with names and member management.
- Abuse reporting with reason taxonomy (spam/selling, abuse, cheating/exam leak, harmful file/link, other), optional details, **reporter anonymity**, routing to section teachers + admin (moderation queue).
- Per-user hide/block of another user's messages.
- Reply/quote threading, copy, delete-for-me (per-user message visibility), message info with read-by list.
- Moderator actions: mute member with duration (mock "1 hour") + reason; remove from group; system messages recording these actions (audit trail).

### 7. Reusable components
`Dialog` (`.dlg`: 22px radius, 8px shadow), `SegmentedControl`, `PersonPickerRow` (selected state), `SelectedChip` (lime mono), `ReasonOptionButton` (single-select card button), `Textarea`, `Checkbox`, `Button` default/primary/danger, `SuccessState` (check tile + title + text + Close), `ContextMenu` (item list, destructive item red), `MessageBubble` (mine preview).

---

## 8. Announcements (student view)

### 1. Route + role
- `/announcements` (and `/announcements/:id`). Student view shown; all roles read. (Publishing UI is faculty/admin — other spec.)

### 2. Layout
- Sidebar: Student nav, **Announcements active** (count 2).
- Header: H1 "Announce**ments**" (`hl` on "ments"); italic "One place for every notice — no more missed WhatsApp forwards."
- Soft card "audience path": label "You get notices sent to" + chips "GEHU" → "B.Tech" → "2023" → "Section B" (last chip lime/ink border = most specific).
- Filter row: segmented radiogroup "All" (selected) | "Important" | "To acknowledge" | "Expired"; search input "Search notices" (max-width 320px, 38px).
- Two columns (flex-wrap): feed (flex `2 1 520px`) and aside (flex `1 1 280px`).

**Feed (cards, gap 18px)**
1. Card: b-bad "important", b-ink "must acknowledge", chip "B.Tech · 2023"; right meta "HOD Office · 2h ago". H2 (26px) "Mid-semester exams start 3 November". Body "The date sheet for all B.Tech 2023 sections is attached. Bring your ID card to every paper. Students below 75% attendance must meet their class coordinator before 30 October." File chip: b-ink "pdf" "datesheet-midsem.pdf". Footer (top border): "Shows until 15 Nov" + right: lime button "I have read this" → after click badge b-ok "✓ acknowledged · {HH:MM}".
2. Card: b-mute "normal", chip "Section B"; "Dr. Meera Joshi · 5h ago". H2 (24px) "DBMS assignment 3 uploaded — due Friday". Body "Questions on normalization (1NF to BCNF). Submit as one PDF in the Section B chat." Files: "pdf" "dbms-assignment-3.pdf", b-mute "img" "er-diagram.png". "Shows until 25 Oct".
3. Card: b-mute "normal", chip "GEHU"; "Admin Office · yesterday". H2 "Library open till 10 PM during exams". Body "From 27 October to 20 November the central library stays open till 10 PM, Monday to Saturday." (no files, no expiry line).
4. Card: b-bad "important", chip "B.Tech"; "Training & Placement · 2d ago". H2 "Pre-placement talk on 28 October, 11 AM". Body "All 3rd and 4th year B.Tech students. Venue: Main Auditorium." Green mono "✓ seen".
5. Soft card (opacity .65, collapsed): b-mute "expired", chip "Section B"; "Prof. Arjun Rawat · 12 Oct". H2 (20px) "OS class moved online on 14 October" (no body).

**Aside**
- Card "Needs your action": "Mid-sem exams notice" — b-ink "ack"; "DBMS assignment 3" — "due Fri".
- Card "By sender": "Section teachers" 14; "HOD Office" 6; "Training & Placement" 4; "Admin Office" 9.
- Neutral callout: "You get a push notification for every new notice. Change this in **Settings**."

### 3. Data shown
- **AudiencePath** for the user: university → program → batch → section labels.
- **Announcement**: id, priority (important / normal), must_acknowledge (bool), audience scope label ("B.Tech · 2023", "Section B", "GEHU", "B.Tech"), sender display (office/unit name or teacher name: "HOD Office", "Training & Placement", "Admin Office", "Dr. Meera Joshi"), created_at (relative: "2h ago", "yesterday", "2d ago", or date "12 Oct"), title, body, attachments[] {filename, type badge pdf/img}, `expires_at` ("Shows until 15 Nov"), optional due date ("due Friday"/"due Fri"), state for me: unread / seen ("✓ seen") / acknowledged (+ ack time) / expired.
- **Needs your action**: list of items = unacknowledged must-ack notices (badge "ack") + notices with upcoming due date ("due Fri").
- **By sender counts**: group key (sender category: "Section teachers" aggregates individual teachers) + count.

### 4. Actions
| Control | Behaviour |
|---|---|
| Filter "All" / "Important" / "To acknowledge" / "Expired" | `GET /announcements?filter=all|important|to_ack|expired`. Default list excludes or de-emphasises expired. |
| Search notices | `?q=` full-text over title/body. |
| File chip | Download/open attachment (authorized URL). |
| "I have read this" | `POST /announcements/:id/acknowledge` → show "✓ acknowledged · HH:MM" (server time). Irreversible; button hidden afterwards. Decrements nav count and "Must acknowledge" stat. |
| Viewing a card | Mark as seen (`POST /announcements/:id/seen`, batched on scroll into view) → "✓ seen". |
| "Needs your action" rows | Scroll to / open that announcement. |
| "By sender" rows | Probably filter by sender (not wired in mock). |
| "Settings" link | → `/settings#notifications`. |

### 5. States & interactions (logic.js)
- State: `acked` (bool), `time` (HH:MM string).
- `ack`: sets acked=true and time = current local HH:MM; toggles between button and badge (`notAck` / `acked`).
- No loading/empty states; filters and search are not wired.

### 6. Features implied beyond a basic app
- **Hierarchical audience targeting** (University → Program → Batch → Section); students receive notices addressed to any ancestor level.
- Priority levels (important / normal).
- **Must-acknowledge** with per-user acknowledgement timestamp (feeds faculty "seen by N of M" reporting elsewhere).
- Per-user **seen tracking**.
- **Expiry** ("Shows until …") with an Expired filter and dimmed rendering.
- Optional **due date** on announcements surfaced in "Needs your action".
- Attachments (PDF, images) on announcements.
- Sender identity as an organisational unit ("HOD Office", "Admin Office", "Training & Placement") separate from the posting user; sender-category aggregation counts.
- Full-text search.
- Push notification per new notice (preference-controlled).

### 7. Reusable components
`SidebarNav`, `PageHeader`, `AudiencePathChips`, `SegmentedControl` (radiogroup), `SearchInput`, `AnnouncementCard` (badges row + chip + meta + H2 + body + FileChips + footer with expiry and ack action; variants: must-ack, seen, expired/soft), `FileChip`, `Button` btn-m ("I have read this"), `Badge` b-bad/b-ink/b-mute/b-ok, `ActionList` card, `CountList` card, `Callout` neutral.

---

## 9. Notifications

### 1. Route + role
- `/notifications`. All roles (student shown). Main max-width 960px.

### 2. Layout
- Sidebar: Student nav, **Notifications active** (no count badge).
- Header: H1 "Notifi**cations**" (`hl` on "cations"); italic "Push and in-app alerts. Quiet hours: 10 PM – 7 AM." (quiet hours from user settings). Actions: ghost "Settings" → `/settings#notifications`; primary "Mark all read".
- Filter radiogroup: "All" (selected) | "Attendance" | "Announcements" | "Meetings" | "Chat".
- Group label "Today" + card list; group label "Earlier this week" + card list.
- Row (`.note`, whole row is a link): 38px icon tile (type icon; tile bg varies) + title (bold) [+ badge] + description (muted) + time (mono) + unread blue dot (if unread). Highlighted urgent row uses light-lime bg.

**Today**
1. Icon pin (lime tile), row bg light-lime: "Attendance open · DBMS" + b-ok "act now"; "Dr. Meera Joshi started attendance in Room 204. Closes in 2 minutes."; "09:00"; unread → attendance marking (MobileAttendOpen).
2. Icon megaphone: "Important notice from HOD Office" + b-ink "acknowledge"; "Mid-semester exams start 3 November."; "08:14"; unread → `/announcements/:id`.
3. Icon video: "OS class starts at 10:00"; "Prof. Arjun Rawat · online · only Section B can join."; "07:55" → PresenceCheck.
4. Icon chat: "4 new messages in Section B"; "Neha: Is the lab moved to 12?"; "09:01" → `/chat/:id`.

**Earlier this week**
5. Icon alert-circle (warn tile): "CN attendance is under review" + b-warn "review"; "Location not accurate (65 m). Your teacher will decide. You can appeal."; "19 Oct" → `/attendance/me`.
6. Icon check (lime tile): "Appeal accepted · DAA" + b-ok "present"; "Dr. Vivek Bisht changed 16 Oct to Present."; "18 Oct" → `/attendance/me`.
7. Icon warning triangle (danger tile): "Computer Networks below 75%" + b-bad "71%"; "Attend the next 3 classes to get back above 75%."; "17 Oct" → `/attendance/me`.
8. Icon phone: "New device linked"; "Redmi Note 12 · Android. Not you? Remove it in Settings."; "16 Oct" → `/settings#devices`.

### 3. Data shown
- **Notification**: id, category (attendance / announcement / meeting / chat / security-device), subtype (attendance_open, attendance_review, appeal_decision, low_attendance, announcement_important/ack, meeting_starting, chat_digest, device_linked), title, body, badge {label, variant} ("act now", "acknowledge", "review", "present", "71%"), icon + tile tone, created_at (time today "09:00", else date "19 Oct"), read flag, highlight flag (urgent/actionable), deep-link target (entity type + id).
- Time grouping: "Today", "Earlier this week" (derived buckets; older presumably "Earlier").
- Chat notifications are **aggregated** per conversation ("4 new messages in Section B" + last message preview).
- User quiet-hours window for subtitle.

### 4. Actions
| Control | Behaviour |
|---|---|
| "Settings" | → `/settings#notifications`. |
| "Mark all read" | `POST /notifications/read-all` (respect active filter?) → remove unread dots. No confirmation. |
| Filter tabs | `GET /notifications?category=`. |
| Row click | Mark read (`POST /notifications/:id/read`) and navigate to deep link. |

### 5. States & interactions (logic.js)
- Static. Unread dot shown for first two rows only. Empty state not designed.

### 6. Features implied beyond a basic app
- Unified notification inbox persisted server-side with read state, categories, deep links, badges.
- Fan-out triggers from: attendance session open, record moved to review, appeal decision, low-attendance threshold crossing, important/must-ack announcement, meeting start reminder (mock sends "OS class starts at 10:00" at 07:55, i.e. ~2 h ahead — likely a morning digest of the day's online classes; make lead time configurable), chat digest, new device linked (security alert).
- **Quiet hours** per user (10 PM – 7 AM) with **override for attendance alerts when a class is running**.
- Push delivery (Web Push / FCM) in addition to in-app.
- Chat notification batching/collapsing per conversation.
- Security notifications for device linking ("Not you? Remove it in Settings").

### 7. Reusable components
`SidebarNav`, `PageHeader` with actions, `SegmentedControl`, `GroupLabel`, `NotificationRow` (icon tile tones: lime / warn / danger / neutral; optional highlight bg; badge; time; unread dot), `Badge` b-ok/b-ink/b-warn/b-bad, `Card` list container.

---

## 10. Settings

### 1. Route + role
- `/settings` (anchors `#account`, `#password`, `#devices`, `#notifications`, `#privacy`). All roles (student shown; device limit text is student-specific).

### 2. Layout
- Sidebar: Student nav, **Settings active**.
- Header: H1 "Settings" (no `hl`); italic "Your account, password, linked devices, alerts and privacy."
- Grid `repeat(auto-fit, minmax(380px, 1fr))`, gap 24px, four cards:

**Card — "Account · from the roster"**
- Definition list (130px): "Name" "Piyush Naula"; "Email" "piyushnaula.230111547@gehu.ac.in"; "Enrollment ID" "230111547" + b-ok "matches roster"; "Role" "Student"; "Section" "B.Tech · 2023 · B".
- Note: "Something wrong here? Only the admin can change roster details."

**Card — "Change password"**
- "Current password" (password); "New password" (placeholder "At least 8 characters"); primary "Send OTP & update".
- Note: "We email you a code before the change is saved."

**Card — "Linked devices"** (right: "2 of 2 used")
- Thick progress bar (100%, ink fill when full).
- Rows: "Redmi Note 12 · Android" + b-ok "this device" + "linked 16 Oct · used for attendance" + ghost small "Remove"; "Chrome · Windows laptop" + "linked 2 Sep · last seen 5d ago" + "Remove".
- Note: "Each student can link 2 devices. One phone cannot mark attendance for many students."
- Danger button "Sign out everywhere".

**Card — "Notifications"**
- Toggle rows (all on): "Attendance opens for my section"; "New announcements"; "Meeting starts / presence check"; "Chat messages"; "Low attendance warning (below 75%)".
- Two time inputs: "Quiet from" 22:00; "Quiet until" 07:00.
- Note: "Attendance alerts still come during quiet hours if a class is running."

- Full-width card "Privacy · your location": grid `repeat(auto-fit, minmax(220px, 1fr))` of 4 info tiles:
  - "Only when you tap" — "We ask for location only after you tap “Mark attendance” in an open session."
  - "No background tracking" — "Never. Not in the app, not in the browser."
  - "Deleted after 30 days" — "We keep only distance, accuracy and the decision. Exact location is deleted."
  - "See every reason" — "All your records and reasons are in **My attendance**." (link → `/attendance/me`)

### 3. Data shown
- **Account (roster, read-only)**: name, email, enrollment_id, enrollment_matches_roster (badge), role, section label.
- **Device[]**: id, label ("Redmi Note 12 · Android"), is_current (derived), linked_at ("16 Oct"), last_seen (relative "5d ago"), used_for_attendance flag / last attendance use; `max_devices` (2), used count → bar %.
- **NotificationPreferences**: attendance_open, announcements, meeting_presence, chat, low_attendance (bools); quiet_from, quiet_until (local time).

### 4. Actions
| Control | Behaviour |
|---|---|
| "Send OTP & update" | `POST /me/password/change/start {current_password, new_password}` → validate current password + rules (≥8 chars incl. number) → email OTP → OTP entry step (UI not designed; reuse Signup OTP component) → `POST /me/password/change/verify`. Likely also revoke other sessions. |
| Device "Remove" | `DELETE /me/devices/:id`. Removing the current device should sign out this device / disable attendance on it. Add confirmation (not designed). Consider cooldown to prevent device swapping abuse. |
| "Sign out everywhere" | `POST /auth/logout-all` (revoke all refresh tokens incl. current) → `/login`. Add confirmation. |
| Notification toggles | `PATCH /me/notification-preferences` (auto-save). |
| Quiet from/until | Same endpoint; store with user's timezone. |
| "My attendance" link | → `/attendance/me`. |

### 5. States & interactions (logic.js)
- Static; no save feedback, validation or confirmation states designed (build must add toasts/errors).

### 6. Features implied beyond a basic app
- Roster-sourced, read-only profile; only admin edits roster.
- Password change gated by **email OTP**.
- **Linked-device management** (max 2 for students), current-device detection, linked date, last-seen, "used for attendance" tracking, removal.
- **Global session revocation** ("Sign out everywhere").
- Per-category notification preferences + **quiet hours** with **attendance-during-class exception**.
- **Location privacy policy enforced in backend**: location captured only at mark time; raw coordinates deleted after 30 days (scheduled purge job), retaining only distance, accuracy and decision.

### 7. Reusable components
`SidebarNav`, `PageHeader` (no actions), `Card` with `label` header, `DefinitionList`, `Badge` b-ok, `PasswordField`, `ProgressBar` (thick; ink fill when at limit), `DeviceRow`, `Button` primary / ghost small / danger, `ToggleRow`, `TimeInput`, `InfoTile` (soft bordered tile).

---

## 11. MyAttendance

### 1. Route + role
- `/attendance/me`. Student only. Main max-width 1280px.

### 2. Layout
- Sidebar: Student nav, **My attendance active**.
- Header: H1 "My **attendance**"; italic "Every decision, with the reason. If something looks wrong, raise an appeal." Action: ghost "Download my record (CSV)".
- Stat tiles `repeat(auto-fit, minmax(160px, 1fr))`:
  1. "Overall" — "82%" — green "above 75% ✓"
  2. "Present" — "107" — "of 131 classes"
  3. "Under review" — "1" (warn colour) — "teacher will decide"
  4. "Absent" — "22" (red) — "1 appeal open"
  5. "Excused" — "1" — "medical leave"
- Subject cards `repeat(auto-fill, minmax(220px, 1fr))` (card + lift): subject, teacher, big % (40px Fraunces), bar, mono footer:
  - "DBMS" / "Dr. Meera Joshi" / "90%" / "26 of 29 · safe"
  - "Operating Systems" / "Prof. Arjun Rawat" / "86%" / "24 of 28 · safe"
  - "Algorithms (DAA)" / "Dr. Vivek Bisht" / "81%" / "21 of 26 · safe"
  - "Software Engg." / "Ms. Ritu Negi" / "79%" / "19 of 24 · can miss 0" (see contradiction 2)
  - "Computer Networks" / "Ms. Sakshi Pant" / "71%" red, red bar, danger card bg / "below 75% · attend next 3" (see contradiction 1)
- Two columns: records (flex `2 1 560px`), aside (flex `1 1 320px`).

**Card — "All records"** (header right: small segmented "All" (selected) | "Only problems")
- Table (min-width 640, h-scroll) columns: "When | Subject | Mode | Status | Why (plain words) | (action)":
  - "21 Oct 09:02" · DBMS · GPS · b-ok "present" · "12 m from teacher · code ok" · —
  - "20 Oct 10:00" · OS · Meeting · b-ok "present" · "52 of 55 min · said “I’m here”" · —
  - "19 Oct 11:30" · CN · GPS · b-warn "review" · "Location not accurate (65 m)" · ghost small "Appeal"
  - "17 Oct 11:30" · CN · GPS · b-bad "absent" · "No response before window closed" · b-blue "appeal open"
  - "16 Oct 14:00" · DAA · GPS · b-ok "present" · "Marked by teacher · “Saw student in class”" · —
  - "15 Oct 09:00" · DBMS · GPS · b-bad "absent" · "Out of range (180 m)" · ghost small "Appeal"
  - "10 Oct" · All · "—" · b-mute "excused" · "Medical leave approved" · —

**Aside**
- Card "Raise an appeal": H2 "I was **present.**"; form:
  - "Class" select (eligible records): "CN · 19 Oct 11:30 · review" (value cn19), "DBMS · 15 Oct 09:00 · absent" (db15).
  - "Reason" select: "GPS did not work / low accuracy", "Phone battery died", "No smartphone that day", "Network problem", "Something else".
  - "Tell the teacher more" textarea (3 rows), placeholder "I sat in the 2nd row. GPS showed 65 m because I was inside the lab."
  - Primary "Send appeal".
  - Success callout (after submit): "Appeal sent. Your teacher will accept or reject it."
- Card "My appeals": rows title + status badge + detail:
  - "CN · 17 Oct" b-blue "open" — "“Phone battery died at 11:28.”" (student's text)
  - "DAA · 16 Oct" b-ok "accepted" — "Dr. Vivek Bisht: “Saw student in class.”" (teacher response)
  - "OS · 3 Oct" b-bad "rejected" — "Joined at 10:41, class ended 10:55." (rejection reason)
- Neutral callout: "Privacy: we keep only distance, accuracy and the decision. Your exact location is deleted after 30 days."

### 3. Data shown
- **Summary** (semester scope): overall % (= present / total = 107/131 = 81.7% → "82%"), threshold check ("above 75% ✓"), present, total classes, under-review count, absent count, open-appeal count among absents, excused count + reason label ("medical leave"). Counts satisfy present + review + absent + excused = total (107+1+22+1 = 131).
- **SubjectAttendance[]**: subject short name, teacher, present, total, %, status label derived: "safe" / "can miss N" / "below 75% · attend next N".
- **AttendanceRecord[]**: id, session datetime ("21 Oct 09:02" = mark time, or session start), subject short name (or "All" for leave), mode (GPS / Meeting / "—"), status (present / review / absent / excused), reason in plain words — generated from evidence: distance from teacher (12 m, 180 m), code ok, GPS accuracy (65 m), minutes attended vs duration (52 of 55), presence-check response ("said “I’m here”"), window closed with no response, teacher manual mark with note, approved leave; appeal state (none / can appeal / open).
- **Appeal[]**: record ref (subject + date), status (open / accepted / rejected), student reason + text, teacher decision note, decided_by.
- Appeal eligibility list (records with status review or absent and no existing appeal, within an appeal window).

### 4. Actions
| Control | Behaviour |
|---|---|
| "Download my record (CSV)" | `GET /me/attendance/export.csv` (own data only). |
| Records filter "All" / "Only problems" | Problems = review + absent (maybe excused excluded). `?filter=problems`. |
| Row "Appeal" | Pre-select that record in the appeal form (scroll/focus to form); clears previous success. |
| "Class" select | Change selected record; clears success message. |
| "Send appeal" | `POST /attendance/records/:id/appeals {reason, details}` → success callout; row action becomes b-blue "appeal open"; "My appeals" gains an "open" row; Home "Open appeals" stat increments; teacher notified. Validate: one open appeal per record; record must be review/absent; reason required. |

### 5. States & interactions (logic.js)
- State: `session` ('cn19' default), `sent` (false).
- `setSession` / `pickCN` / `pickDB` → set session and `sent=false`. `submit` → preventDefault, `sent=true` → success callout shown below form (form remains visible).
- Note: the select `value` binding is not reflected in the mock's reason/textarea; no validation or error copy.

### 6. Features implied beyond a basic app
- **Explainable attendance decisions**: every record stores structured evidence (distance, accuracy, code check, minutes in meeting, presence-check response, manual override note) and renders a plain-language reason.
- **Under-review state** for borderline evidence (low GPS accuracy) awaiting teacher decision.
- **Teacher manual marking** with mandatory note ("Saw student in class").
- **Excused / leave records** spanning all subjects for a date (medical leave approval workflow).
- **Appeals workflow** with reason taxonomy, free text, statuses, teacher response, notifications both ways; appeal on both "review" and "absent" records.
- Per-subject threshold maths (safe / can-miss / classes-needed) — server-computed.
- Personal data export (CSV).
- Location data retention: raw coordinates purged after 30 days.

### 7. Reusable components
`SidebarNav`, `PageHeader` with action, `StatTile` (number colour variants warn/red), `SubjectCard` (lift; danger variant with tinted bg), `ProgressBar`, `SegmentedControl` (small), `DataTable` with row action cell (button or badge), `Badge` b-ok/b-warn/b-bad/b-mute/b-blue, `Select`, `Textarea`, `Callout` success / neutral, `AppealRow`.

---

## Appendix — Consolidated backend feature list implied by these 11 screens

1. Domain-locked auth (`@gehu.ac.in`) with roster-driven role/section; remember-device sessions; login routing by account state.
2. Email OTP service (signup, password reset, password change): 6 digits, 10-min TTL, resend cooldown, 5-failure / 15-min lockout.
3. Enrollment-ID parsing from email + roster cross-check → mismatch flag with **per-capability gating** (attendance blocked, chat/announcements allowed).
4. Pending-approval queue for non-roster GEHU emails; approval email.
5. Onboarding state, roster confirmation, roster-dispute flag, auto-join section chat.
6. Device binding: max 2 per student, named devices, current-device detection, linked/last-seen/used-for-attendance, remove, device-linked security notification.
7. Session management: revoke all sessions on password reset and via "Sign out everywhere".
8. Notification system: persisted inbox, categories, deep links, badges, unread/mark-all-read, push subscriptions, per-category preferences, quiet hours with in-class attendance override, chat digests.
9. Chat: section chats auto-created and roster-synced, read-only broadcast channels, groups, DMs, moderators, presence, typing, delivery/read receipts (group read counts), offline outbox resync, attachments ≤ 25 MB, shared-media index, in-chat search, per-user mute, reply, delete-for-me, hide/block a user, moderator mute (duration + reason) & remove with system messages.
10. Reporting/moderation: reason taxonomy, optional details, anonymous reporter, routed to section teachers + admin.
11. Announcements: hierarchical audience (University → Program → Batch → Section), priority, must-acknowledge with timestamp, seen tracking, expiry, due date, attachments, sender org units, full-text search, filter counts.
12. Timetable per section (time, subject, room/online/lab, teacher) and live-class detection.
13. Attendance sessions: short windows (default 2 min) with server countdown, GPS + code mode (radius, accuracy threshold → review, distance), meeting mode (minutes attended, presence check), teacher manual mark with note, excused/leave records.
14. Explainable decisions (structured evidence → plain-language reason), under-review queue.
15. Appeals: create (reason enum + text), states open/accepted/rejected, teacher response, notifications.
16. Analytics: per-subject and overall %, threshold (75%, configurable), trend vs last month, period filters (week / month / semester), can-miss / classes-needed maths.
17. Section-restricted meetings with host invite override; meeting-ended vs not-found handling.
18. Location privacy: just-in-time capture only, raw coordinates purged after 30 days (scheduled job), keep distance/accuracy/decision.
19. Personal attendance CSV export.
20. Realtime channel (WebSocket/SSE) for attendance-open banner, live feed, unread counts, chat events.
