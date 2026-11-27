> **Historical document (M11).** GPS attendance (geofence, rotating code, student phone flow, projector, room presets) and device binding were removed in M11; classroom attendance is now teacher roll call or CSV import. GPS/device content below is kept for history only — see [`07-roll-call-attendance.md`](design/07-roll-call-attendance.md) for the current design.

# NextWave — Campus Communication and Smart Attendance Platform

**Project type:** PBL (Project Based Learning)
**Target organization (first user):** Graphic Era Hill University (GEHU)
**Document type:** System Design (problem, requirements, HLD, LLD, tech stack, folder structure, risks, improvements)

> Note on words: This document uses simple English on purpose. Where a technical word is needed, it is explained the first time it is used.

**Version 1.1 change:** The shared canvas now uses **Excalidraw** (open-source drawing board) with our own sync server. Sections changed: 6.7, 7, 8, 10, 11.2, 12.1, 12.5, 12.8, 13, 15, 16, 18, 19, 20, 22.

---

## Table of Contents

1. Problem Statement
2. Why the First Version Was "Too Basic"
3. Goals and Non-Goals
4. Users and Roles
5. Assumptions (please verify these)
6. Functional Requirements
7. Non-Functional Requirements
8. Rough Size Estimates (Back-of-Envelope)
9. Web or Mobile App? (Decision)
10. Tech Stack
11. High-Level Design (HLD)
12. Low-Level Design (LLD)
    - 12.1 Data Model (Database Tables)
    - 12.2 Organization Tree and Announcement Targeting
    - 12.3 GPS Attendance — Full Logic
    - 12.4 Meeting Attendance — Full Logic
    - 12.5 Shared Canvas — Excalidraw Integration
    - 12.6 Chat — Delivery and Ordering
    - 12.7 REST API List
    - 12.8 Real-Time (Socket) Events
13. Making Sure "Nothing Breaks" (Failure Handling)
14. Security and Privacy
15. Folder Structure
16. Testing and Evaluation Plan (How We Prove It Works)
17. Missing Points You Should Add
18. Improvements and Unique Ideas
19. Risks and Honest Limits
20. Roadmap (Phases)
21. Questions to Ask Your Teacher / Users
22. What to Revisit When the System Grows

---

## 1. Problem Statement

In a university, three daily tasks are slow, scattered, or easy to cheat:

1. **Taking attendance is slow.** In a normal class, the teacher calls each roll number. For 60 students this can take 5 to 10 minutes of class time. It also allows "proxy" attendance (a friend answers for an absent student).
2. **Messages are scattered.** Announcements come through many places: WhatsApp groups, notice boards, emails. Students miss messages. Teachers cannot easily send one message to "all 3rd year B.Tech" or "only Section B".
3. **Online classes are hard to manage.** In outside tools (like Google Meet or Zoom):
   - Anyone with the link can join, even people outside the university.
   - Taking attendance needs extra steps (or extensions).
   - On shared whiteboards, a student can erase everything or write wrong things, and no one can tell who did it.

**Problem in one line:**
*A university needs one closed, trusted platform where only its own members can chat, receive targeted announcements, join online classes, and have their attendance taken quickly and fairly — with the teacher always in control.*

---

## 2. Why the First Version Was "Too Basic"

The first version was a real-time chat app (text, images, videos). Many such apps already exist (WhatsApp, Telegram, Slack). Adding words like "scalable" or "real-time" does not make it unique.

The new version is stronger because it solves **university-specific problems** that general chat apps do not solve:

| General chat app | NextWave |
|---|---|
| Anyone can sign up | Only university email IDs can sign up |
| Groups made by hand | Groups match real structure: Course → Year → Section |
| No attendance | GPS attendance + meeting attendance, with teacher review |
| Whiteboard with no tracking | Shared canvas (Excalidraw) where every stroke, shape, and text has an owner |

**Important:** Using GPS, WebSockets, or video calls is **not novelty by itself**. The real value (and what you should present) is:
- **Trust-aware attendance**: the system does not just say "present/absent". It also says "not sure — teacher please check", and keeps a record of every change.
- **Accountable collaboration**: every action on the canvas is linked to a real, verified person.

---

## 3. Goals and Non-Goals

### Goals
- Only verified university members can use the app.
- Teachers can take attendance in under 1 minute (instead of 5–10 minutes).
- Teachers always have the final say on attendance (Human-in-the-Loop).
- Announcements reach exactly the right group (whole university, a course, a year, or a section).
- Online meetings with a shared canvas that is fast and shows who drew what.
- The app keeps working when the network is weak (reconnects, retries, no lost messages).

### Non-Goals (for now)
- We are **not** building our own video technology from zero. We will use an open-source media server (explained later).
- We are **not** replacing the university's official ERP / result system. We only export attendance as CSV.
- We are **not** making attendance 100% automatic. A teacher always reviews and finalizes.
- No public sign-up for people outside the university.

---

## 4. Users and Roles

| Role | What they can do |
|---|---|
| **Student** | Chat, read announcements, join meetings, mark attendance when a session is open, see own attendance, raise an appeal |
| **Faculty (Teacher)** | Everything a student can do + post announcements to their own sections/courses, start GPS attendance, create meetings, take meeting attendance, review and fix attendance, export CSV |
| **Head (HOD / Course Coordinator)** | Faculty powers + post to whole course/department, see reports for the course |
| **Admin** | Upload student and teacher lists (roster), build the course/year/section structure, assign teachers to sections, manage roles, see audit logs |

**Important rule:** The role (student or teacher) must come from the **admin's roster list**, not from the email format. Email format only helps us read the enrollment ID.

---

## 5. Assumptions (please verify these)

1. GEHU student emails follow a fixed pattern, for example: `firstnamelastname.230111547@gehu.ac.in` (name, dot, enrollment ID). **Check the exact pattern with real emails** before writing the parsing code.
2. Faculty emails may follow a different pattern (they may not have an enrollment ID).
3. University emails are on Google Workspace (they open in Gmail). If yes, we can use "Sign in with Google" and allow only the `gehu.ac.in` domain. If not, we use email OTP login.
4. Most students have a smartphone with GPS. Some will not, or their GPS will fail — so a manual path is always needed.
5. Scale: around 20,000 users (students + staff). This is a guess; change the numbers in Section 8 if your real numbers are different.

---

## 6. Functional Requirements

"Functional requirements" = what the system must **do**.

### 6.1 Login and Identity
- FR-1: User signs in only with a `@gehu.ac.in` email.
- FR-2: The server checks the login token itself (not the browser) and checks the domain.
- FR-3: On first login, the system matches the email to the admin roster. If the email is not in the roster, the account is "pending" until an admin approves.
- FR-4: The system reads the enrollment ID from the email and also stores it from the roster. If they do not match, flag it for the admin.
- FR-5: Each student can link a limited number of devices (example: 2). This helps stop one phone marking attendance for many students.

### 6.2 Organization Structure
- FR-6: Admin can create a tree: University → Department/Course (B.Tech) → Year/Batch (2023) → Section (A, B, C).
- FR-7: Admin can upload a CSV to add students to sections and assign teachers to sections.
- FR-8: When a section is created, a section chat group is created automatically.

### 6.3 Chat (existing feature, improved)
- FR-9: One-to-one chat, group chat, and section chat.
- FR-10: Send text, images, videos, and files (with size limits).
- FR-11: Show sent / delivered / read status.
- FR-12: No message is lost or shown twice, even if the network drops.
- FR-13: Report a message; teachers/admins can mute a user in a section group.

### 6.4 Announcements
- FR-14: Faculty/Head/Admin can post an announcement to one or more targets: whole university, a course, a year, or a section.
- FR-15: A user sees an announcement if they belong to the target or to any group under it. (Example: an announcement to "B.Tech 2023" reaches Sections A, B, and C of 2023.)
- FR-16: A poster can only post to targets they have permission for.
- FR-17: Announcements can have priority (normal / important), attachments, and an expiry date.
- FR-18: Poster can see "Seen by 210 of 240".
- FR-19: Push notification for new announcements.

### 6.5 GPS Attendance (in a classroom or hall)
- FR-20: Teacher starts an attendance session for a section. The teacher's current location becomes the center point.
- FR-21: Teacher sets the radius (example: 10 m to 100 m) and the time window (example: 2 minutes).
- FR-22: Students of that section get a notification and tap "Mark Attendance". The app sends their location.
- FR-23: The teacher's screen shows a **rotating code** (changes every 20 seconds). Students must type it. (This proves they can see the board — explained in Section 12.3.)
- FR-24: The system puts each student in one of three groups: **Present**, **Needs Review**, or **Absent**.
- FR-25: When the window ends, students who did not respond are marked Absent.
- FR-26: **Human-in-the-Loop:** teacher sees the list, can change any status, can add a student by hand, and must write a short reason for changes.
- FR-27: Teacher presses "Finalize". After this, the record is locked (only admin can unlock, and this is logged).
- FR-28: Teacher can export attendance as CSV.

### 6.6 Meetings (online classes)
- FR-29: Faculty can create a meeting for a section, a course, or invited people only.
- FR-30: Only logged-in university users who are allowed can join. Outsiders cannot join even with the link.
- FR-31: Audio, video, screen share, and in-meeting chat.
- FR-32: Host can mute participants and remove participants.

### 6.7 Shared Canvas (inside a meeting) — built with Excalidraw
- FR-33: All participants see the same canvas in real time. Tools: pen, shapes, arrows, text, select/move, undo/redo.
- FR-34: Host chooses the canvas mode:
  - **Host only:** only the host can draw, edit, and erase. Others can only watch.
  - **Everyone draws, edit own only:** everyone can draw; each person can move, edit, or erase only their own elements; host can change anything. *(Recommended default.)*
  - **Everyone full:** everyone can draw, edit, and erase anything (still fully logged).
- FR-35: Host can stop (block) one specific user from drawing.
- FR-36: Every element (stroke, shape, text) stores who made it. Selecting it shows the name. The system also stores who last changed it.
- FR-37: "Clear board" is host-only, and the old board is saved so it can be brought back ("Undo clear").
- FR-38: Erased elements are not truly deleted. They are hidden and can be restored by the host.
- FR-39: Canvas can be exported as PNG/SVG/PDF after the meeting.
- FR-39a: Any change that breaks the rules is undone on the user's screen and shown in the host's activity list.

### 6.8 Meeting Attendance
- FR-40: Teacher can press "Take Attendance" at any time during the meeting.
- FR-41: The system takes a snapshot of who is in the meeting at that moment (identity comes from the verified login, not from the display name).
- FR-42: Optional "Presence Check": a pop-up appears for all students; they must tap "I'm here" within 60 seconds. This stops students who joined and left their laptop.
- FR-43: The system also records join and leave times, so total time in the meeting is known.
- FR-44: The result is compared with the section roster: students not in the meeting are Absent.
- FR-45: Same Human-in-the-Loop review and CSV export as GPS attendance.

### 6.9 Reports and Appeals
- FR-46: Student can see own attendance percentage per subject.
- FR-47: Student can raise an appeal ("I was present, GPS failed") with a reason. Teacher accepts or rejects.
- FR-48: Teacher/Head can see section reports and a list of students below a set percentage (example: 75%).

---

## 7. Non-Functional Requirements

"Non-functional requirements" = **how well** the system must work.

| Area | Target (example — measure and adjust) |
|---|---|
| **Chat delay** | Message reaches the other user in under 300 ms (p95) on campus Wi-Fi |
| **Canvas delay** | A change (stroke, shape, move, erase) appears on others' screens in under 150 ms (p95) on campus Wi-Fi |
| **Attendance speed** | Whole class marked within the 2-minute window; server answers each request in under 500 ms |
| **Availability** | 99.5% during class hours (about 3.5 hours of downtime per month allowed) |
| **No data loss** | Zero lost or duplicate messages; attendance records never lost |
| **Scalability** | Handle around 6,000 users online at the same time; can add more servers when needed |
| **Security** | Only verified university users; every attendance change logged |
| **Privacy** | Location taken only during an open attendance session; raw location deleted after a short time |
| **Usability** | A student can mark attendance in under 3 taps |
| **Maintainability** | Clear modules, typed code, automated tests, one-command local setup |
| **Device support** | Works on Android, iPhone, and desktop browsers |

> "p95" means 95 out of 100 requests are faster than this number. It is a better measure than the average because it shows the slow cases too.

---

## 8. Rough Size Estimates (Back-of-Envelope)

These numbers are **guesses** to help choose the design. Replace them with real numbers.

**Users**
- Total users: ~20,000
- Online at the busiest time (say 30%): ~6,000 open connections

**Chat**
- 20,000 users × 50 messages/day = 1,000,000 messages/day
- Average: ~12 messages per second. Busy time (×10): ~120 messages per second.
- Text storage: 1,000,000 × ~1 KB = ~1 GB per day → ~365 GB per year. (Fine for PostgreSQL with table partitioning; also plan an old-message archive.)
- Media is much bigger → store in object storage (not in the database) and set size limits.

**GPS Attendance**
- Worst case: 100 classes start attendance at 9:00 AM, 60 students each = 6,000 requests in ~2 minutes
- That is about 50 requests per second. This is small; one server can handle it. But the **burst** (everyone at once) must be tested.

**Meetings**
- Example: 30 meetings at the same time × 60 people = 1,800 people in calls.
- Video needs the most bandwidth. Keep student cameras off by default. Use a media server (SFU) so each person sends their video only once.

**Canvas**
- Each user sends only changed elements, at most about 20 messages per second (throttled to ~50 ms).
- 60 people drawing at once in the worst case → up to ~1,200 small messages per second in one meeting. Usually far less, since most students are not drawing at the same time. This is fine with WebSockets, but it must be load tested.
- A freehand stroke with 200 points ≈ 3–5 KB per message. Fine on campus Wi-Fi.

**Conclusion:** At university scale, we do **not** need microservices. A well-built **modular monolith** (one backend app with clean separate modules) that can run as 2–3 copies behind a load balancer is enough, plus a separate media server.

---

## 9. Web or Mobile App? (Decision)

| Point | Web App (browser) | Mobile App (Android/iOS) |
|---|---|---|
| Reaching users | Just open a link | Must install |
| Development time | Faster, one code base | Slower |
| GPS | Works (browser location), but less control | Better accuracy control |
| Fake location detection | Very weak | Better (Android can tell if mock location is on) |
| Bluetooth / Wi-Fi checks (extra proof of being in the room) | Not possible on iPhone browsers | Possible |
| Video meetings + canvas | Very good on laptop/desktop | Good, but small screen for canvas |
| Push notifications | Possible (Web Push), limited on iPhone | Reliable |

### Recommendation
**Build web first, then add a mobile app for attendance.**

- **Phase 1:** A **web app** (works on phone browsers too, and can be "installed" as a PWA — Progressive Web App). Chat, announcements, meetings, canvas, and basic GPS attendance with the rotating code.
- **Phase 2:** A **React Native (Expo) mobile app** that shares the same backend and much of the same code. Use it for stronger attendance (mock-location check, device binding, Bluetooth/Wi-Fi checks) and better notifications.

**Why:** Meetings and canvas are best on a laptop, and the web reaches everyone fast. Attendance needs deeper phone features that browsers do not give. Using React on web and React Native on mobile lets your team share TypeScript types and logic.

**Trade-off:** Two front ends = more work. If your team is small or time is short, do Phase 1 only and show Phase 2 as "future work" with a clear reason.

---

## 10. Tech Stack

| Layer | Choice | Why | Alternatives |
|---|---|---|---|
| Language | **TypeScript** everywhere | One language for front end and back end; fewer bugs because of types | JavaScript (no types) |
| Web front end | **React + Vite** (or Next.js), Tailwind CSS | Popular, fast, lots of help online | Vue, Angular |
| Mobile (Phase 2) | **React Native with Expo** | Shares code and skills with React | Flutter (different language) |
| Backend | **Node.js with NestJS** | Clear module structure, built-in WebSocket support, good for teams | Express (simpler but less structure), Go |
| Real-time | **Socket.IO** with **Redis adapter** | Auto reconnect, rooms, works across many servers | Raw WebSocket (`ws`) |
| Main database | **PostgreSQL** | Our data is relational (users, sections, attendance); strong transactions | MySQL |
| Cache / live state | **Redis** | Online status, rate limits, socket sharing between servers, counters | — |
| Background jobs | **BullMQ** (uses Redis) | CSV export, notifications, closing sessions on time, media processing | RabbitMQ |
| File storage | **S3-compatible storage** (MinIO locally, AWS S3 / Cloudflare R2 in cloud) | Large files stay out of the database | Local disk (does not scale) |
| Video / audio | **LiveKit** (open-source SFU) | Building video from zero is very hard; LiveKit handles rooms, tokens, and reconnects | mediasoup (more control, more work), Jitsi |
| NAT help for calls | **coturn** (TURN server) | Some networks block direct connections; TURN passes the traffic | Use the TURN that comes with LiveKit |
| Canvas | **Excalidraw** (`@excalidraw/excalidraw`, MIT license) + **our own sync server** over Socket.IO | Ready drawing tools; our server adds permissions, author tracking, and logs | Build from zero on HTML5 Canvas (more work); tldraw (check its license first) |
| Auth | **Google Sign-In (OpenID Connect)** with domain check; JWT access + refresh tokens | No passwords to store | Email OTP |
| Validation | **Zod** (shared schemas) | Same checks on client and server | class-validator |
| Push | **Firebase Cloud Messaging** + Web Push | Free, works for Android and web | OneSignal |
| Deployment | **Docker + Docker Compose**, **Nginx** as reverse proxy | Easy one-command setup; same setup everywhere | Kubernetes (too heavy for now) |
| Monitoring | **Prometheus + Grafana**, structured logs (Pino) | See delay, errors, and load | Simple log files |
| Testing | **Jest** (unit), **Supertest** (API), **Playwright** (end-to-end), **k6** (load) | Cover all levels | Vitest, Cypress |

---

## 11. High-Level Design (HLD)

### 11.1 Architecture Diagram

```mermaid
flowchart TB
    subgraph Clients
        W[Web App - React]
        M[Mobile App - React Native - Phase 2]
    end

    LB[Nginx - Load Balancer + HTTPS]

    subgraph Backend["NextWave API (NestJS) - 2 or more copies"]
        AUTH[Auth + Users]
        ORG[Org Structure]
        CHAT[Chat]
        ANN[Announcements]
        ATT[Attendance]
        MEET[Meetings]
        CANVAS[Canvas]
        AUDIT[Audit Log]
        GW[Socket Gateway]
    end

    WORKER[Worker - BullMQ jobs]
    PG[(PostgreSQL)]
    REDIS[(Redis)]
    S3[(Object Storage - MinIO/S3)]
    LK[LiveKit Media Server]
    TURN[TURN Server]
    PUSH[FCM / Web Push]

    W --> LB
    M --> LB
    LB --> Backend
    W <-. audio/video .-> LK
    M <-. audio/video .-> LK
    LK --- TURN
    Backend --> PG
    Backend --> REDIS
    Backend --> S3
    Backend --> LK
    LK -- webhooks: join/leave --> MEET
    Backend --> WORKER
    WORKER --> PG
    WORKER --> PUSH
    W -- upload with signed URL --> S3
```

### 11.2 Main Parts and Their Jobs

| Part | Job |
|---|---|
| **Nginx** | HTTPS, sends traffic to backend copies, supports WebSocket upgrade, sticky sessions |
| **Auth module** | Google login, domain check, roster match, tokens, device linking |
| **Org module** | University → Course → Year → Section tree; who belongs where; who teaches what |
| **Chat module** | Conversations, messages, read status |
| **Announcement module** | Post to targets, feed for each user, seen count |
| **Attendance module** | GPS sessions, rotating codes, decisions, review, finalize, CSV |
| **Meeting module** | Create meetings, give LiveKit join tokens to allowed users only, record join/leave, meeting attendance |
| **Canvas module** | Receive Excalidraw element changes, check version and permission, give order numbers, save, send to others, undo bad changes on the sender's screen |
| **Audit module** | Store every important change (who, what, when, why) |
| **Socket Gateway** | One real-time connection per user; routes events to modules |
| **Worker** | Slow jobs outside the main request: CSV files, push notifications, auto-closing sessions, canvas snapshots, image thumbnails |
| **PostgreSQL** | Main permanent data |
| **Redis** | Fast temporary data: online users, rate limits, socket messages between servers, live canvas boards, canvas order counters |
| **Object Storage** | Images, videos, files, canvas snapshots, CSV exports |
| **LiveKit** | Audio, video, screen share |

### 11.3 Why a Modular Monolith (not Microservices)

- **Simpler**: one code base, one deployment, easy to debug for a student team.
- **Still scalable**: we can run many copies behind Nginx. Redis lets copies share real-time events.
- **Ready to split later**: each module has its own folder, its own database tables, and talks to others through clear service functions. If one module (for example, chat) becomes very busy later, it can be moved out into its own service.

**Trade-off:** If one module has a serious bug that crashes the process, all modules on that copy go down. Running 2+ copies and health checks reduces this risk.

---

## 12. Low-Level Design (LLD)

### 12.1 Data Model (Database Tables)

Main tables (PostgreSQL). `PK` = primary key, `FK` = link to another table.

```text
organizations
  id PK, name, email_domain ("gehu.ac.in"), created_at

org_units                      -- the tree: course / year / section
  id PK, org_id FK, parent_id FK (null for top),
  type (DEPARTMENT | COURSE | YEAR | SECTION), name, path (e.g. "btech/2023/B")

users
  id PK, org_id FK, email UNIQUE, name,
  enrollment_id UNIQUE NULL, role (STUDENT | FACULTY | HEAD | ADMIN),
  status (PENDING | ACTIVE | BLOCKED), created_at

unit_members
  unit_id FK, user_id FK, member_role (STUDENT | TEACHER | HEAD), PK(unit_id, user_id)

devices
  id PK, user_id FK, device_hash, platform, first_seen_at, last_seen_at, is_active

-- Chat
conversations
  id PK, type (DIRECT | GROUP | SECTION), unit_id FK NULL, title, created_by

conversation_members
  conversation_id FK, user_id FK, last_read_seq, is_muted, PK(conversation_id, user_id)

messages
  id PK, conversation_id FK, seq (number inside this conversation),
  sender_id FK, client_msg_id, type (TEXT | IMAGE | VIDEO | FILE),
  body, media_id FK NULL, created_at, edited_at NULL, deleted_at NULL
  UNIQUE(conversation_id, seq)
  UNIQUE(sender_id, client_msg_id)     -- stops duplicates on retry

media
  id PK, owner_id FK, storage_key, mime_type, size_bytes, status (UPLOADING | READY | BLOCKED)

-- Announcements
announcements
  id PK, author_id FK, title, body, priority (NORMAL | IMPORTANT),
  created_at, expires_at NULL

announcement_targets
  announcement_id FK, unit_id FK, PK(announcement_id, unit_id)

announcement_reads
  announcement_id FK, user_id FK, read_at, PK(announcement_id, user_id)

-- Attendance
attendance_sessions
  id PK, unit_id FK (section), teacher_id FK, mode (GEO | MEETING),
  meeting_id FK NULL, subject,
  center_lat, center_lng, center_accuracy_m, radius_m,
  code_secret (server only), code_interval_s,
  opens_at, closes_at, status (OPEN | REVIEW | FINAL)

attendance_records
  session_id FK, student_id FK,
  status (PRESENT | REVIEW | ABSENT | EXCUSED),
  decided_by (SYSTEM | TEACHER), reason_codes TEXT[],
  distance_m NULL, accuracy_m NULL, device_id FK NULL,
  submitted_at NULL, updated_at, updated_by FK NULL
  PK(session_id, student_id)

attendance_appeals
  id PK, session_id FK, student_id FK, reason, status (OPEN | ACCEPTED | REJECTED),
  decided_by FK NULL, created_at, decided_at NULL

-- Meetings
meetings
  id PK, host_id FK, unit_id FK NULL, title,
  access (SECTION | COURSE | ORG | INVITE), canvas_mode,
  status (SCHEDULED | LIVE | ENDED), media_room_name, starts_at, ended_at

meeting_invites
  meeting_id FK, user_id FK

meeting_presence_events
  id PK, meeting_id FK, user_id FK, event (JOIN | LEAVE | CHECK_OK), at

-- Canvas
canvas_boards
  id PK, meeting_id FK, mode, last_seq, snapshot_key NULL, snapshot_seq NULL

canvas_elements                -- latest copy of each Excalidraw element
  board_id FK, element_id (Excalidraw id), owner_id FK,
  type, version, data JSONB (the full Excalidraw element),
  is_deleted, deleted_by FK NULL, updated_by FK, created_at, updated_at
  PK(board_id, element_id)

canvas_changes                 -- change log: audit, activity list, catch-up, replay
  board_id FK, seq, element_id NULL, actor_id FK,
  action (CREATE | UPDATE | DELETE | RESTORE | CLEAR | UNDO_CLEAR | MODE_CHANGE | BLOCK_USER | REJECTED),
  version NULL, reason NULL, data JSONB NULL, at
  PK(board_id, seq)

canvas_blocked_users
  board_id FK, user_id FK, blocked_by FK, at, PK(board_id, user_id)

-- Audit
audit_logs
  id PK, actor_id FK, action, entity_type, entity_id, before JSONB, after JSONB,
  note, at
```

**Index tips:** `messages(conversation_id, seq)`, `attendance_records(student_id)`, `announcement_targets(unit_id)`, `meeting_presence_events(meeting_id, user_id)`.

### 12.2 Organization Tree and Announcement Targeting

The university is stored as a tree:

```text
GEHU (org)
 └── B.Tech (COURSE)
      ├── 2023 (YEAR)
      │    ├── Section A
      │    ├── Section B
      │    └── Section C
      └── 2024 (YEAR)
           └── ...
```

**Who sees an announcement?**
A user sees an announcement if it targets **their section or any parent of their section**.

Example: Piyush is in `B.Tech → 2023 → Section B`. His "parent chain" is: Section B, 2023, B.Tech, GEHU. He sees announcements targeted at any of these four.

**How the feed is built ("fan-out on read"):**
1. Find the user's units and all their parents (cache this in Redis; it rarely changes).
2. `SELECT announcements WHERE id IN (SELECT announcement_id FROM announcement_targets WHERE unit_id IN (...)) ORDER BY created_at DESC LIMIT 20`.

**Why "on read" and not "on write"?** "On write" would copy each announcement into every student's inbox (20,000 copies for a university-wide post). "On read" stores it once. At our size, the read query is fast. **Trade-off:** if the system becomes very large, we may switch to "on write" for faster feeds.

**Who can post where:**
- Teacher → only sections they teach (and courses if they are Head).
- Admin → anywhere.
- The server checks this every time, not just the UI.

### 12.3 GPS Attendance — Full Logic

#### The honest problem with "GPS only"
Before the design, you must know these limits (your teacher will likely ask):

1. **GPS is weak indoors.** Inside buildings, phone location can be off by 10–50 m or more. It changes from phone to phone.
2. **GPS does not know the floor.** A student in the class **directly above or below** can be inside the same circle and get marked present.
3. **Fake location apps exist.** A student can fake their GPS from the hostel.
4. **Proxy with phones.** One student can carry a friend's phone and mark for both.

So "GPS only" is **not enough**. We use **layers of proof**, plus a teacher review.

#### Layers of proof

| Layer | What it proves | Phase |
|---|---|---|
| 1. Logged in with verified university account | It is a real student of this section | 1 |
| 2. GPS inside the circle (with accuracy check) | Student is near the room | 1 |
| 3. **Rotating code** on the teacher's screen/projector (changes every 20 s) | Student can **see the board right now** → in the room, right floor | 1 |
| 4. Device binding (one device = one student per session) | Stops one phone marking for many | 1 |
| 5. Mock-location detection (Android app) | Stops fake GPS apps | 2 |
| 6. Bluetooth signal from teacher's phone, or campus Wi-Fi check | Extra proof of being close | 2 (optional) |
| 7. **Teacher review** | Human final decision | 1 |

Layer 3 (rotating code) is cheap, works on any phone, and fixes the "different floor" and "from the hostel" problems in most cases. A student could still send the code to a friend outside by message, but since the code changes every 20 seconds **and** GPS must also match, this becomes much harder.

#### Session flow

```mermaid
sequenceDiagram
    participant T as Teacher App
    participant API as Backend
    participant R as Redis
    participant S as Student App
    participant Q as Worker

    T->>API: Start session (section, radius, duration, teacher location + accuracy)
    API->>API: Check teacher teaches this section
    API->>R: Save session (OPEN), secret for codes
    API->>Q: Schedule "close session" job at closes_at
    API-->>T: Session id + code display screen
    API->>S: Push + socket event "attendance open"
    loop every 20 s
        T->>T: Show new code (made from secret + time)
    end
    S->>S: Get fresh location (high accuracy, up to 3 readings)
    S->>API: Submit {sessionId, lat, lng, accuracy, code, deviceId}
    API->>API: Run checks (see below), save record
    API-->>S: Result: Present / Under review / Rejected (with reason)
    API-->>T: Live counter update
    Q->>API: Time over → close session
    API->>API: Mark all non-responders ABSENT, status = REVIEW
    T->>API: Review, edit with reasons, Finalize
    API->>API: Lock records, write audit log
    T->>API: Export CSV
```

#### The rotating code (how it works)
- When the session starts, the server makes a random secret (kept only on the server and on the teacher's screen session).
- Code = first 6 digits of `HMAC(secret, floor(now / 20 seconds))`. This is the same idea as the codes in Google Authenticator (TOTP).
- The server accepts the **current** code and the **previous** one (to allow for small delays).
- The teacher's screen shows the code big, so it can be shown on the projector.

#### Distance check (Haversine formula)
Distance between two points on Earth:

```ts
function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000; // Earth radius in meters
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
```

#### Decision rules
Every phone gives an **accuracy** value (in meters) with the location. We use it to decide how sure we are.

Let:
- `d` = distance between student and teacher
- `R` = radius set by teacher
- `aS` = student accuracy, `aT` = teacher accuracy
- `MAX_ACC` = biggest accuracy we trust (example: 50 m; tune this in testing)

```text
1. Session not OPEN, or student not in this section      → REJECT (not saved)
2. Code wrong                                            → REJECT (student can try again before time ends)
3. Device already used by another student in this session → REVIEW (reason: SHARED_DEVICE)
4. Mock location detected (mobile app)                   → REVIEW (reason: MOCK_LOCATION)
5. aS > MAX_ACC                                          → REVIEW (reason: LOW_ACCURACY)
6. d <= R                                                → PRESENT
7. d <= R + aS + aT  (near the edge, could be inside)    → REVIEW (reason: NEAR_BOUNDARY)
8. else                                                  → ABSENT (reason: OUT_OF_RANGE)
```

Notes:
- **Server time is used**, never the phone's clock.
- **Rate limit:** a student can submit at most, say, 5 times per session.
- Each submission is saved with reason codes, so the teacher sees **why** a student is in "Review".

#### Teacher review screen (Human-in-the-Loop)
Three tabs: **Present (52)**, **Needs Review (5)**, **Absent (3)**.
- Each "Review" row shows the reason in plain words: "Location not accurate (65 m)", "Same phone used by 230111548".
- Teacher can: Approve, Mark Absent, Mark Present by hand, Mark Excused.
- Every change needs a short note (can be chosen from a list, like "Saw student in class").
- All changes go to `audit_logs`.
- "Finalize" locks the session. After that, only an appeal or an admin can change it.

#### Privacy rule
- Location is asked **only while a session is open** and only after the student taps "Mark Attendance".
- Store only distance, accuracy, and decision for the long term. Delete raw latitude/longitude after a short time (example: 30 days, or after appeal time ends).

### 12.4 Meeting Attendance — Full Logic

**Identity:** Every participant joined using a verified university login. The backend gives the LiveKit join token only after checking that the user is allowed in this meeting. The token holds the user's internal ID. So we **always know the real person** — we do not need to read names from the screen.

**Presence tracking:**
- LiveKit sends webhook events to our backend: participant joined / left.
- We save them in `meeting_presence_events`.
- From these, we can calculate how many minutes each student was in the meeting.

**Taking attendance:**

```mermaid
sequenceDiagram
    participant T as Teacher
    participant API as Backend
    participant S as Students in meeting

    T->>API: Take attendance (optional: presence check ON, 60 s)
    API->>API: Snapshot of who is connected now
    API->>S: Pop-up "Tap I'm here" (if presence check ON)
    S->>API: I'm here (within 60 s)
    API->>API: Compare with section roster + join/leave history
    API-->>T: Present / Review / Absent list
    T->>API: Review, edit, Finalize
    T->>API: Export CSV
```

**Decision rules (example — let the teacher choose the settings):**

```text
In roster but never joined                                      → ABSENT
Connected at snapshot AND answered presence check               → PRESENT
Connected at snapshot BUT did not answer presence check         → REVIEW (NO_RESPONSE)
Not connected at snapshot BUT was in meeting >= X% of the time  → REVIEW (LEFT_EARLY / RECONNECTING)
Joined but total time < Y minutes                               → REVIEW (SHORT_STAY)
Not in roster but joined (guest from another section)           → shown separately, not counted
```

**Why the presence check?** Being "connected" only means the browser tab is open. A student can join and walk away. The pop-up is a light, fair proof of attention. The teacher can turn it off.

**CSV columns:**

```text
enrollment_id, name, email, section, status, decided_by, reason, join_time, leave_time, total_minutes, presence_check, note
```

Same review, finalize, audit, and appeal flow as GPS attendance. Both modes save into the same `attendance_sessions` and `attendance_records` tables (only `mode` is different), so reports work the same way.

### 12.5 Shared Canvas — Excalidraw Integration (Full Logic)

#### Decision: use Excalidraw for the drawing, build our own sync
We use **Excalidraw** (open source, MIT license, free to use) as the drawing board inside meetings. It gives us, for free: pen (freehand), shapes, arrows, text, select/move, undo/redo, zoom, and export to PNG/SVG.

**What Excalidraw does NOT give us:** the npm package (`@excalidraw/excalidraw`) does **not** come with real-time collaboration. We must build the sync ourselves. This is actually good for us, because **our sync server is where accountability and permissions live** — and that is our own main work in this feature.

**Why we do NOT use Excalidraw's own collab server (`excalidraw-room`):** it is built for end-to-end encryption, so the server only passes data along and **cannot read the drawing**. Our server must read every change to check "who did this" and "is this person allowed". So we send Excalidraw data through **our own Socket.IO backend** instead.

| | Our own canvas from zero (old plan) | Excalidraw + our sync server (new plan) |
|---|---|---|
| Drawing tools | Only pen + eraser at first | Pen, shapes, arrows, text, select, undo, export — ready |
| Time to build | Long | Shorter |
| Real-time sync | We build it | We build it (same) |
| Who did what / permissions | We build it | We build it (same) |
| Control over drawing details | Full | Less (we follow Excalidraw's data format) |
| Bundle size | Small | Large → load it only on the meeting page |
| "What did your team build?" (PBL) | Everything | Sync server, permission engine, author tracking, restore + audit, activity log |

#### How Excalidraw stores a drawing
A board is a list of **elements**. Every stroke, shape, arrow, or text is one element. The important fields:

```text
id            unique id of the element
type          "freedraw" | "rectangle" | "ellipse" | "arrow" | "line" | "text" | ...
version       number that goes up every time the element changes
versionNonce  random number, changes with every version
isDeleted     true when erased (the element is NOT removed, only hidden)
customData    free field for our own data → we put authorId here
```

Two things make Excalidraw a good fit for us:
- **`version`** lets us find what changed and which copy is newer.
- **`isDeleted`** means erasing is already a soft delete. Restore = set it back to `false`.

#### Sync design (server is the single judge)

```mermaid
sequenceDiagram
    participant A as Student A (Excalidraw)
    participant API as Canvas module (server)
    participant R as Redis (live board)
    participant B as Other users

    A->>A: Draws / moves / erases → onChange
    A->>A: Pick only elements with version > last known version
    A->>API: canvas:update {boardId, elements} (throttled ~50 ms)
    API->>R: Read stored copy of each element
    API->>API: Check version + permission for each element
    alt allowed and newer
        API->>R: Save element, add change to log with seq
        API-->>A: canvas:ack {seq}
        API-->>B: canvas:update {seq, actorId, elements}
        B->>B: Merge into scene (updateScene)
    else not allowed or older
        API-->>A: canvas:revert {elements: server copies, reason}
        A->>A: Put server copy back on screen
    end
```

**Client side (web app):**
1. Render `<Excalidraw />` and keep a handle to its API (the `excalidrawAPI` prop).
2. Keep a map `knownVersion[elementId]`.
3. In `onChange`, collect only elements where `version > knownVersion[id]`. Send them in one `canvas:update` message, **throttled to about every 50 ms**. Update `knownVersion` after sending.
4. When a new element is created by this user, set `customData.authorId = myUserId` (for display). The server checks this value — it is never trusted alone.
5. When remote elements arrive: for each one, keep the remote copy if its `version` is higher than the local copy. **Do not replace an element this user is drawing or typing in right now.** Then call `updateScene({ elements })`.
6. **Stop echo loops:** set `knownVersion[id]` to the remote version **before** calling `updateScene`, so the same elements are not sent back to the server.
7. Live cursors: use `onPointerUpdate`, send `canvas:pointer` (throttled ~50 ms), and show others as collaborators with their names.

**Server side (canvas module) — for every incoming element:**

```text
stored = current copy in Redis (or null if new)

1. User is blocked on this board                      → REVERT (BLOCKED)
2. stored is null (new element):
     mode does not allow this user to draw            → REVERT (NO_DRAW_PERMISSION)
     customData.authorId != this user                 → REVERT (BAD_AUTHOR)
     else → save, owner = this user                   → ACCEPT (CREATE)
3. incoming.version <= stored.version                 → REVERT (STALE)  -- someone else changed it first
4. customData.authorId != stored owner                → REVERT (BAD_AUTHOR)  -- owner can never change
5. Work out the action:
     isDeleted false → true   = DELETE
     isDeleted true → false   = RESTORE
     anything else            = UPDATE (move, resize, recolor, edit text)
6. Check permission for the action (table below)      → ACCEPT or REVERT (NO_PERMISSION)
7. On ACCEPT: seq = INCR canvas:{boardId}:seq in Redis,
   save element in Redis, add row to change log, send to others.
```

**Permission table:**

| Action | HOST_ONLY | DRAW_ALL_EDIT_OWN (default) | ALL_FULL |
|---|---|---|---|
| Create | Host | Everyone (not blocked) | Everyone (not blocked) |
| Update / Delete **own** element | Host | Everyone | Everyone |
| Update / Delete **other's** element | Host | Host only | Everyone |
| Restore | Host | Host (or owner restoring own) | Host (or owner restoring own) |
| Clear board, change mode, block user | Host | Host | Host |

Note: in Excalidraw, "erase" and "move" are both just changes to an element. So in the default mode, a student cannot erase **and** cannot move or edit another person's drawing. This is stricter and fairer than "erase own only".

**Why "server decides" and not "every client merges"?** If two people change the same element at the same moment, both send the same next version. The one that reaches the server first wins. The second one gets `STALE` and its screen shows the winner's copy. Every client ends up with the same picture, and every accepted change has a `seq` number and an owner in the log.

#### UI settings (inside Excalidraw)
- **HOST_ONLY mode:** non-host users get `viewModeEnabled = true` (they can see but not draw).
- Hide Excalidraw's own "clear canvas" button for non-hosts (through `UIOptions`). We add our own host-only "Clear board" button that goes through the server.
- **Images: turn off the image tool in Phase 1.** Images make the board heavy and need their own upload path. Later, upload them through our normal media upload (signed URL) and store only a link.
- The exact prop names can change between Excalidraw versions. **Pin one exact version** in `package.json` and follow the docs for that version.

#### Accountability features (our own work on top of Excalidraw)
- **Who made this?** When a user selects an element, a small side panel shows the owner's name and the last person who changed it (from the server's records).
- **Author view:** a toggle that lists everyone who drew, with a count. Tap a name to highlight only that person's elements.
- **Activity list (host):** "Rahul deleted 12 elements at 10:42", "Neha's change to Aman's arrow was blocked". Built from the change log.
- **Erased items (host):** a list of elements with `isDeleted = true`. Host can restore one, many, or all by one person.
- **Clear board (host):** marks every element as deleted, by the host, in one logged action. Before that, a snapshot is saved, so "Undo clear" is one click.
- **Block a user:** host taps a name → that user's changes are reverted from then on.
- **Rate limit:** example, max 20 `canvas:update` messages per second per user. Extra messages are dropped and logged.

#### Storage

| Where | What | Why |
|---|---|---|
| Redis hash `canvas:{boardId}:elements` | Latest copy of every element | Very fast reads and writes during the meeting |
| Redis counter `canvas:{boardId}:seq` | Order number | Atomic: no two changes get the same number |
| PostgreSQL `canvas_elements` | Latest copy + owner + who deleted | Permanent; the worker copies from Redis every ~2 seconds and at meeting end |
| PostgreSQL `canvas_changes` | Change log with `seq`, actor, action | Audit, activity list, catch-up after reconnect, replay |
| Object storage | Snapshots (full board JSON) and final PNG/PDF export | Late joiners load fast; "Undo clear"; post-meeting pack |

**Keeping the log small:** while someone draws a long freehand stroke, the same element gets many versions. The worker keeps only the **last version per element per 500 ms** in the stored log (the live sync still sends all of them). This keeps replay smooth without saving thousands of tiny steps.

#### Late joiners and reconnecting
- **New person joins:** server sends the full current board from Redis (`canvas:state`) and the latest `seq`.
- **Reconnect:** client sends `lastSeq`. If the gap is small (example: under 500 changes), the server sends only the missed changes. If it is big, it sends the full board again.
- **Gap check:** every `canvas:update` from the server carries `seq`. If a client sees `seq` jump (for example from 120 to 123), it asks for the missing ones.

#### Speed — will it be fast?
Excalidraw's drawing on screen is fast. The real delay comes from **our sync**, so these rules matter:
- Send **only changed elements**, never the full board.
- **Throttle to ~50 ms.** Fast enough to look live, but avoids flooding the network.
- A long freehand stroke sends all its points each time it changes. This is fine for normal strokes. If tests show large messages, send `freedraw` elements a bit less often while drawing (example: every 100 ms) and always send the final version on pen-up.
- Server checks are simple (Redis read + compare), so they add only a few milliseconds.
- **Load Excalidraw only on the meeting page** (lazy loading with `React.lazy`), so the rest of the app stays fast.
- Serve Excalidraw's fonts and assets from our own server (check the docs for the asset path setting), so the board does not depend on an outside CDN on campus Wi-Fi.
- Sticky sessions: users of one meeting stay on the same server copy when possible; the Redis adapter covers the rest.

**Target:** a change appears on other screens in under 150 ms (p95) on campus Wi-Fi. **This must be measured** (see Section 16), not assumed.

#### Things to test for this feature
- Two users move the same shape at the same moment → both screens end with the same result.
- In default mode, a student tries to erase or move another's element → it comes back within one round trip, and the activity list shows it.
- Host clears the board, then "Undo clear" → everything comes back with the correct owners.
- A student loses network for 30 seconds while others draw → after reconnect, the board matches.
- A user sends a fake `authorId` → rejected.
- 60 users drawing at once → measure delay and server CPU.

### 12.6 Chat — Delivery and Ordering

**Problem:** On a weak network, a message can be sent twice, arrive out of order, or get lost.

**Solution:**
1. The client makes a unique `clientMsgId` (UUID) for every message and keeps it in an **outbox** until the server confirms.
2. The server saves the message. If the same `clientMsgId` comes again, the database unique rule stops a duplicate; the server just returns the saved message.
3. The server gives each message a `seq` number inside its conversation (one after another). Clients show messages sorted by `seq`.
4. After saving, the server sends the message to all members (through Redis adapter if they are on other servers) and sends an **ack** to the sender with the `seq`.
5. On reconnect, the client sends "my last seq for each conversation". The server sends what was missed.
6. Read receipts: client sends `read up to seq N`. Server updates `last_read_seq`.

**Media upload:**
1. Client asks the API for an upload link (signed URL, valid for a few minutes).
2. Client uploads the file **directly** to object storage (it does not pass through our API server — saves load).
3. Client sends the chat message with `mediaId`.
4. Worker checks file type and size, makes a thumbnail, and sets status to READY.

### 12.7 REST API List (main ones)

```text
Auth
  POST   /auth/google              (Google ID token → our access + refresh tokens)
  POST   /auth/refresh
  POST   /auth/logout
  POST   /devices                  (register this device)

Org (admin)
  POST   /admin/units              (create course/year/section)
  POST   /admin/roster/import      (CSV upload → job)
  POST   /admin/units/:id/teachers
  GET    /units/mine               (my sections)

Chat
  GET    /conversations
  GET    /conversations/:id/messages?afterSeq=&limit=
  POST   /media/upload-url

Announcements
  POST   /announcements            (title, body, targets[])
  GET    /announcements/feed?cursor=
  POST   /announcements/:id/read
  GET    /announcements/:id/stats  (seen count — poster only)

Attendance
  POST   /attendance/sessions                    (teacher: start GEO session)
  POST   /attendance/sessions/:id/submit          (student)
  GET    /attendance/sessions/:id                 (teacher: live list)
  PATCH  /attendance/sessions/:id/records/:studentId   (teacher: change status + note)
  POST   /attendance/sessions/:id/finalize
  GET    /attendance/sessions/:id/export.csv
  GET    /attendance/me                           (student: my %)
  POST   /attendance/appeals

Meetings
  POST   /meetings
  POST   /meetings/:id/join-token  (checks access → LiveKit token)
  POST   /meetings/:id/attendance  (teacher: take attendance → creates MEETING session)
  POST   /webhooks/livekit         (join/leave events; signature checked)
  GET    /meetings/:id/canvas/snapshot
  GET    /meetings/:id/canvas/activity      (host: change log)
  GET    /meetings/:id/canvas/export.png
```

### 12.8 Real-Time (Socket) Events

```text
Client → Server                       Server → Client
---------------------------------     ----------------------------------------
chat:send {clientMsgId, convId, ...}  chat:ack {clientMsgId, seq}
chat:read {convId, seq}               chat:new {message}
chat:sync {convId: lastSeq, ...}      chat:read_update {convId, userId, seq}
                                      announcement:new {summary}
attendance:subscribe {sessionId}      attendance:open {sessionId, closesAt}
                                      attendance:update {counts}   (teacher)
                                      attendance:closed {sessionId}
meeting:presence_ok {meetingId}       meeting:presence_check {meetingId, until}
canvas:join {boardId, lastSeq}        canvas:state {elements, seq, mode}  or  canvas:missed {changes}
canvas:update {boardId, elements[]}   canvas:update {seq, actorId, elements[]}   (to others)
                                      canvas:ack {seq}                            (to sender)
                                      canvas:revert {elements[], reason}          (to sender)
canvas:pointer {x, y}                 canvas:pointer {userId, name, x, y}
canvas:clear / canvas:undo_clear      canvas:mode {mode}
canvas:restore {elementIds[]}         canvas:blocked {userId}
canvas:mode {mode}  (host only)
canvas:block {userId} (host only)
```

All event payloads are checked with shared Zod schemas. Every event is also checked for permission on the server.

---

## 13. Making Sure "Nothing Breaks" (Failure Handling)

| What can go wrong | What the system does |
|---|---|
| Network drops during chat | Outbox + retry with same `clientMsgId`; sync missed messages by `seq` on reconnect |
| Socket server copy crashes | Clients auto-reconnect to another copy (Socket.IO does this); state is in Redis/Postgres, not in server memory |
| Teacher's phone dies during attendance | Session lives on the server; the worker closes it on time; teacher can review later from any device |
| Student's GPS fails | Student lands in "Review" or "Absent"; teacher can mark by hand; student can appeal |
| Many students submit at the same second | Light checks only; records written with one simple insert; tested with load tests |
| Same request sent twice | Idempotent design (unique keys) → no double records |
| Video server has a problem | Chat and canvas still work (they do not depend on LiveKit) |
| Canvas change lost | Client compares `seq`; if a gap is found, asks the server for missed changes; if the gap is big, loads the full board again |
| Two users change the same element at once | Server keeps the first one; the second gets `STALE` and sees the winner's copy — all screens stay the same |
| Student breaks canvas rules | Server sends `canvas:revert`; their screen goes back; host sees it in the activity list |
| Worker is down | Jobs wait in the Redis queue and run when it is back; "close session" also checked when someone opens the session |
| Database is slow | Timeouts, connection pool, indexes; show "saving..." in UI instead of freezing |
| Bad file upload | Type/size check before READY; never served as a web page |
| Admin roster mistake | Changes logged; can be undone |

**Also add:**
- **Health check endpoints** (`/health`) so Nginx stops sending traffic to a broken copy.
- **Graceful shutdown:** when a server stops, it finishes current requests and tells sockets to reconnect elsewhere.
- **Database backups** every day, and **test a restore** at least once.
- **Feature flags:** turn a broken feature off without stopping the whole app.

---

## 14. Security and Privacy

**Login**
- Check the Google ID token **on the server**: right audience, not expired, `email_verified` is true, and the domain is `gehu.ac.in` (check both the `hd` value and the email ending).
- Short-lived access token (example: 15 minutes) + refresh token (stored in an HttpOnly cookie on web).

**Access control**
- Check role **and** scope on every request: a teacher can only manage sections they teach.
- Never trust IDs sent by the client for "who am I" — take it from the token.

**Data protection**
- HTTPS and WSS (secure WebSocket) everywhere.
- Secrets (database passwords, API keys, LiveKit keys) in environment variables or a secret manager. **Never commit them to GitHub.** Add `.env` to `.gitignore` and share only a `.env.example` with fake values.
- Signed URLs for files, with short expiry.
- Rate limits on login, attendance submit, chat send, canvas updates.

**Privacy (very important for location data)**
- Ask for location permission with a clear message: "Used only to mark attendance while a session is open."
- No background location tracking. Ever.
- Keep raw location for a short time only, then delete.
- Students can see their own attendance records and the reason for each decision.
- India has a data protection law (the Digital Personal Data Protection Act, 2023). Ask your university about their rules for storing student data before a real launch.

**Audit**
- Every attendance change, role change, canvas clear/restore, and admin action goes into `audit_logs`.

---

## 15. Folder Structure

A **monorepo** (one Git repository for all parts) using **pnpm workspaces** (and optionally Turborepo for faster builds).

```text
nextwave/
├── apps/
│   ├── web/                         # React + Vite web app
│   │   ├── src/
│   │   │   ├── app/                 # routes, layout, providers
│   │   │   ├── features/
│   │   │   │   ├── auth/
│   │   │   │   ├── chat/
│   │   │   │   ├── announcements/
│   │   │   │   ├── attendance/      # teacher code screen, review screen, student submit
│   │   │   │   ├── meetings/        # LiveKit room UI, presence check pop-up
│   │   │   │   ├── canvas/          # Excalidraw wrapper (lazy loaded), sync client, author panel, activity list, erased items
│   │   │   │   └── admin/           # roster import, units tree
│   │   │   ├── lib/                 # api client, socket client, outbox
│   │   │   ├── components/          # shared UI
│   │   │   └── styles/
│   │   └── tests/                   # Playwright end-to-end tests
│   │
│   ├── mobile/                      # React Native (Expo) — Phase 2
│   │   └── src/features/attendance/ # GPS, mock-location check, device binding
│   │
│   ├── api/                         # NestJS backend
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── config/              # env loading and checks
│   │   │   ├── common/              # guards (auth, roles), filters, interceptors, rate limit
│   │   │   ├── modules/
│   │   │   │   ├── auth/
│   │   │   │   ├── users/
│   │   │   │   ├── org/
│   │   │   │   ├── chat/
│   │   │   │   ├── media/
│   │   │   │   ├── announcements/
│   │   │   │   ├── attendance/
│   │   │   │   │   ├── attendance.controller.ts
│   │   │   │   │   ├── attendance.service.ts
│   │   │   │   │   ├── attendance.gateway.ts
│   │   │   │   │   ├── decision.engine.ts    # the rules from Section 12.3 (pure function, easy to test)
│   │   │   │   │   ├── rotating-code.ts
│   │   │   │   │   ├── geo.ts                # haversine
│   │   │   │   │   ├── dto/
│   │   │   │   │   └── attendance.spec.ts
│   │   │   │   ├── meetings/
│   │   │   │   ├── canvas/
│   │   │   │   │   ├── canvas.gateway.ts     # socket events
│   │   │   │   │   ├── canvas.service.ts     # Redis board, change log, snapshots
│   │   │   │   │   └── canvas.spec.ts
│   │   │   │   ├── notifications/
│   │   │   │   ├── reports/
│   │   │   │   └── audit/
│   │   │   ├── realtime/            # socket gateway, Redis adapter setup
│   │   │   └── database/            # Prisma or TypeORM schema + migrations
│   │   └── test/                    # API tests (Supertest)
│   │
│   └── worker/                      # BullMQ jobs
│       └── src/jobs/                # close-session, csv-export, push, canvas-snapshot, media-check
│
├── packages/
│   ├── shared/                      # TypeScript types, Zod schemas, socket event names, constants
│   ├── canvas-core/                 # permission rules + version checks + action detection (CREATE/UPDATE/DELETE/RESTORE), used by BOTH client and server
│   └── ui/                          # shared React components (optional)
│
├── infra/
│   ├── docker-compose.yml           # postgres, redis, minio, livekit, coturn, api, worker, web, nginx
│   ├── nginx/nginx.conf
│   ├── livekit/livekit.yaml
│   └── monitoring/                  # prometheus.yml, grafana dashboards
│
├── load-tests/                      # k6 scripts: attendance burst, chat, canvas
├── docs/
│   ├── nextwave.md                  # this document
│   └── adr/                         # Architecture Decision Records (one short file per big decision)
├── .env.example                     # fake values only
├── .gitignore                       # includes .env
├── package.json
└── pnpm-workspace.yaml
```

**Why `canvas-core` and `decision.engine.ts` are separate:** these hold the most important logic. Keeping them as **pure functions** (input → output, no database) makes them very easy to test, and the same canvas rules run on both client and server, so they never disagree. (The client uses them only to show hints like "you can't edit this"; the server is the real guard.)

**ADR tip:** For each big choice (web vs app, monolith vs microservices, Excalidraw vs building our own canvas), write a short file: *context, decision, other options, why*. Teachers like this in PBL reviews.

---

## 16. Testing and Evaluation Plan (How We Prove It Works)

A PBL project is judged on **evidence**, not only features. Plan these from the start.

### 16.1 Baseline (what we compare against)
- **Manual roll call**: time it in 2–3 real classes (seconds per class).
- **Google Meet/Zoom** for meetings: how long does it take a teacher to get attendance today?

### 16.2 Metrics

| Feature | Metric | How to measure |
|---|---|---|
| GPS attendance | Time to take attendance | Stopwatch: start → finalize |
| GPS attendance | **False positive rate** (marked present but was absent) | Compare with teacher's manual head count (ground truth) |
| GPS attendance | **False negative rate** (marked absent/review but was present) | Same as above |
| GPS attendance | % of students in "Review" | From system data |
| GPS attendance | Teacher edits per session | From audit log |
| Meeting attendance | Match rate with manual list | Compare with a manual check |
| Canvas | p95 delay (change → seen by others) | Timestamps in test clients |
| Canvas | Rule-breaking changes reverted (should be 100%) | Scripted test users try to edit others' elements |
| Canvas | All screens match after a session | Compare final element lists from every test client |
| Chat | p95 delivery delay; lost/duplicate messages | Load test + counters |
| System | Errors under load | k6 load test: 6,000 sockets, 100 attendance sessions at once |
| Users | Ease of use | Short survey (for example, the SUS — System Usability Scale) |

### 16.3 Real-world tests to run (and report honestly)
- Classroom on the ground floor vs the same position one floor up (does the floor problem happen? does the rotating code fix it?).
- Different phones (cheap and expensive Android, iPhone).
- GPS off, poor network, airplane mode for 30 seconds then back.
- A fake GPS app (on your own test phone) — is it caught?
- Two students using one phone.
- Student leaves the meeting tab open and walks away — does the presence check catch it?
- Two students erasing or moving each other's drawings in each canvas mode.

### 16.4 Types of tests
- **Unit tests:** decision engine, rotating code, haversine, canvas permission and version rules (`canvas-core`), announcement targeting.
- **API tests:** permission checks (a teacher of Section A cannot finalize Section B).
- **End-to-end tests:** full flows in Playwright.
- **Load tests:** k6 for bursts.

> Do not report numbers you did not measure. If a test fails (for example, floor detection is not perfect), report it and explain the fix (Review + teacher). Honest limits make the project **stronger**, not weaker.

---

## 17. Missing Points You Should Add

1. **Admin panel and roster import** — without it, the system does not know who is in which section. This is the base of everything.
2. **Role from roster, not from email** — email format alone cannot tell student from teacher safely.
3. **Timetable link (optional but strong)** — if the system knows "Section B has DBMS in Room 204 at 10 AM", the teacher's attendance screen can pre-fill the section and subject, and you can save a default location/radius per room.
4. **Appeal flow** — students must have a fair way to fix wrong attendance.
5. **Attendance reports** — % per subject, low-attendance alerts (example: below 75%).
6. **No-smartphone path** — teacher can mark by hand; this is why Human-in-the-Loop matters.
7. **Notifications system** — push + in-app; a "quiet hours" setting.
8. **Moderation in chat** — report, mute, remove from group.
9. **Data retention rules** — how long to keep messages, locations, recordings.
10. **Accessibility** — readable font sizes, keyboard use on web, color contrast.
11. **Multiple devices / logout everywhere** — and a limit on linked devices.
12. **Monitoring and logs** — you cannot fix what you cannot see.
13. **Backup and restore** — tested at least once.

---

## 18. Improvements and Unique Ideas

Pick a few and do them well. More features ≠ better project.

1. **Confidence-based attendance (core idea):** Instead of only Present/Absent, every record has a **reason** and a **confidence level**. The teacher spends time only on the unsure cases. This is your main "Human-in-the-Loop" story.
2. **Rotating projector code:** Cheap, works on every phone, fixes floor and remote-marking problems. Easy to demo.
3. **Canvas replay:** After the meeting, play back the whiteboard step by step from the `canvas_changes` log (already in order, with owners). Useful for revision.
4. **Post-meeting pack:** When a meeting ends, auto-post to the section chat: canvas as PDF + attendance summary (for the teacher) + chat highlights.
5. **Per-room presets:** Teacher saves "Room 204 → center point, radius 15 m". Next time, one tap. (Also avoids a bad teacher GPS reading.)
6. **Anomaly flags for teachers:** "This phone marked attendance for 2 students this week." Show as information for the teacher to judge — not as an automatic punishment.
7. **Announcement "must acknowledge":** For important notices (exam dates), students must tap "I have read this", and the teacher sees who has not.

---

## 19. Risks and Honest Limits

| Risk | Effect | How we reduce it |
|---|---|---|
| Indoor GPS is not accurate | Wrong present/absent | Accuracy check, Review group, rotating code, teacher review |
| Floor problem | Students from other rooms marked present | Rotating code on projector |
| Fake GPS | Remote attendance | Rotating code; mock-location check in mobile app; device binding |
| Code shared on WhatsApp quickly | Remote attendance | Short code life (20 s) + GPS must match + anomaly flags; still not perfect — teacher review is the last line |
| iPhone browsers limit some features | Weaker checks on iPhone web | Mobile app in Phase 2 |
| Video is heavy | Lag, high server cost | Use LiveKit; cameras off by default; simulcast (sending different quality levels) |
| Small team, big scope | Unfinished project | Phases; finish core features first; cut "nice to have" |
| Privacy concerns about location | Students/teachers refuse to use it | Location only during session; clear message; short storage |
| Over-trusting the system | Unfair marks | System never finalizes alone; appeals exist |
| Excalidraw update changes its API | Canvas breaks after an upgrade | Pin one exact version; keep all Excalidraw code inside one wrapper folder; upgrade only after tests pass |
| Excalidraw bundle is large | Slow first load of meeting page | Lazy load only on the meeting page; serve its assets from our server |
| Excalidraw's own UI lets users try to edit others' elements | Confusion when changes bounce back | Show a clear message ("Only the owner or host can change this") with the revert |

---

## 20. Roadmap (Phases)

Adjust weeks to your semester.

**Phase 0 — Foundation (1–2 weeks)**
Monorepo, Docker Compose, CI (automatic tests on every push), Google login with domain check, roster import, org tree.

**Phase 1 — Core (4–6 weeks)**
1. Chat improvements (outbox, `seq`, sync, media via signed URLs)
2. Announcements with targeting and seen count
3. GPS attendance (web) with rotating code, decision engine, review, finalize, CSV
4. Meetings with LiveKit + access control
5. Shared canvas: Excalidraw + our sync server, modes, ownership, soft delete, activity list, snapshots
6. Meeting attendance with presence check

**Phase 2 — Strength (3–4 weeks)**
Mobile app for attendance (mock-location check, device binding), appeals, reports, push notifications, canvas replay.

**Phase 3 — Proof (2 weeks)**
Pilot in real classes, collect metrics from Section 16, load tests, fix issues, write final report with real numbers.

**Suggested demo order for the review:** problem → manual roll call time → NextWave attendance (live, with projector code) → teacher review of a "Review" case → meeting with canvas showing "who drew this" → CSV export → measured results.

---

## 21. Questions to Ask Your Teacher / Users

Before building, talk to 3–5 teachers and 10+ students:

1. How long does attendance really take today? How often is proxy attendance a problem?
2. Would teachers accept reviewing 3–5 "unsure" students per class?
3. Do students accept sharing location only during attendance?
4. Is there an official attendance system (ERP)? What CSV format does it accept?
5. What is the exact email format for students and for faculty?
6. Do teachers use projectors in every room (needed for the rotating code)?
7. In online classes, do teachers want a presence check, or is join/leave time enough?

Their answers will change some settings, and including them in your report shows real **problem discovery**, which PBL reviewers look for.

---

## 22. What to Revisit When the System Grows

- **Chat storage:** if messages grow very large, move old messages to cheaper storage, or move chat to a database built for heavy writes (for example, Cassandra/ScyllaDB).
- **Announcement feed:** switch from "fan-out on read" to "fan-out on write" if feeds become slow.
- **Split modules into services:** chat and canvas real-time are the first candidates.
- **Multiple organizations:** the `org_id` column already allows other universities to join later (multi-tenant). Add strict checks so one organization can never see another's data.
- **Canvas:** if Excalidraw later ships official collaboration plugins, check if they allow server-side permission checks before switching. Consider a CRDT library (like Yjs) only if you need offline editing.
- **Media:** add a CDN (content delivery network) for faster image/video loading.

---

*End of document.*
