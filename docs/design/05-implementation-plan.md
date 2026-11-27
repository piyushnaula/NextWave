# NextWave — Implementation Plan

## SDLC approach
Iterative / incremental: 12 milestones (M0–M11), each a **vertical slice** (DB → API → realtime → UI → tests) that runs end to end on `docker compose up` + `npm run dev`. Core logic first (pure engines with tests), then the screens that use it. Each milestone ends with: tests green, lint + typecheck clean, `secure-code-review` checklist, `docs/PROGRESS.md` updated. Task-level tracking lives in `docs/PROGRESS.md`.

## Repository layout
```
nextwave/
├── apps/
│   ├── api/                  NestJS (main.ts = HTTP+WS, main.worker.ts = BullMQ)
│   │   ├── prisma/           schema.prisma, migrations/, seed.ts (self-consistent GEHU demo data)
│   │   └── src/{config,common,realtime,database,modules/*}
│   └── web/                  React + Vite
│       └── src/{app,shells,components,features/*,lib,styles}
├── packages/
│   ├── shared/               Zod schemas, types, socket event names, reason-code copy, policy defaults, attendance maths
│   └── canvas-core/          decide(), action detection, permission table (pure, used by API + web)
├── infra/                    docker-compose.yml (postgres, redis, s3 (SeaweedFS), mailpit, livekit), compose.prod.yml (+api x2, worker, web, nginx), nginx/, livekit/, scripts/backup.*
├── load-tests/               k6: roll-call save burst (M11), chat, canvas
├── docs/                     nextwave.md, design/, PROGRESS.md
├── .env.example  .gitignore  package.json (npm workspaces)
```

## Milestones (vertical slices)
| # | Slice | Definition of done |
|---|---|---|
| M0 | **Foundation** — monorepo, infra compose, NestJS skeleton (config validation, pino, health, error filter, Zod pipe, auth guard stub), Prisma schema v1 + migration + seed, web skeleton with design system + all shells, shared/canvas-core packages, lint/typecheck/test scripts | `docker compose up` + `npm run dev` shows styled login; `npm test` runs; health endpoints green |
| M1 | **Identity** — signup/OTP/verify, login, refresh rotation, logout(-all), reset, change password, roster match, pending, ID mismatch gate, devices (limit) *(superseded by M11: removed)*, onboarding, access-state pages, sessions list, Settings page | Screens: Main, Signup, AccessStates, Onboarding, Settings. API tests for lockout, reuse detection, domain/pattern, device limit |
| M2 | **Org & admin base** — units tree CRUD (+ section chat), subjects, teaching assignments, timetable, roster validate/commit/undo, approvals, users & roles, flags, policies (versioned), feature flags, audit log | Screens: AdminConsole, AdminOrg, AdminRoster, AdminUserDetail, AdminSettings, AdminAudit. Roster import tests (all problem types) |
| M3 | *(superseded by M11 — GPS flow, room presets, student mobile flow and projector removed; review edits, manual add, finalize/unlock and ERP CSV kept)* **GPS attendance core** — haversine, rotating code, decision engine (pure, exhaustive tests), sessions start/extend/close/finalize/unlock, submit with locks + attempts + best-wins + shared-device both, delayed close + lazy close, live socket updates, review edits with notes + audit, manual add, CSV (ERP profile), room presets, student mobile flow, projector | Screens: StartAttendance, LiveCode, ReviewAttendance, SessionSummary, Sessions, MobileAttend Open/Code/Present/Review/Out, FacultySettings (presets/defaults). Concurrency test: 60 parallel submits, same-device race |
| M4 | **Announcements & notifications** — targeting + scope, feed (fan-out on read), read/ack, stats with recipient snapshot, remind, non-ack CSV, attachments, notification inbox, Web Push, quiet hours | Screens: Announcements, ComposeAnnouncement, AnnouncementStats, Notifications. Targeting unit tests (ancestor visibility, poster scope) |
| M5 | **Chat** — conversations (direct/group/section/broadcast), seq + idempotent send, outbox (IndexedDB), sync, receipts, typing/presence, media upload + checks, reply/delete-for-me/hide, mute, moderation mute/remove, reports, admin moderation | Screens: Chat, ChatActions, AdminModeration. Tests: duplicate clientMsgId, seq gap-free under concurrency, reconnect sync |
| M6 | **Meetings** — CRUD, access check + LiveKit token, webhooks, room UI (tiles, screen share, chat, hand raise, host controls), student meetings list | Screens: Meetings, StudentMeetings, MeetingRoom, AccessStates restricted. Access tests (outsider, other section, banned) |
| M7 | **Canvas** — canvas-core decide (exhaustive tests), gateway + Lua CAS + stream, worker flush, Excalidraw wrapper (lazy) with sync client (knownVersion, echo guard, gap detection), modes, block/unblock, clear/undo, restore, author tags + cursors, activity/erased, export, replay | Screens: MeetingCanvas, StudentCanvas, CanvasActivity. Tests: concurrent same-element edits converge, fake authorId rejected, mode matrix |
| M8 | **Meeting attendance** — snapshot, presence check (server deadline), meeting decision engine (tests), result review/finalize/CSV, recap + post pack, canvas replay player | Screens: MeetingTakeAttendance, PresenceCheck, MeetingAttendance, MeetingRecap |
| M9 | **Appeals, reports, dashboards** — appeals with evidence, section/course reports + below list + warn + CSV, my attendance (+ export), student home, faculty home | Screens: Appeals, MyAttendance, Reports, SectionReport, StudentHome, FacultyHome |
| M10 | **Ops & hardening** — retention purge (location purge *superseded by M11: removed*), mute expiry, system page (health, queues, backups, flags), `/metrics`, rate limits audit, Playwright e2e for 5 key journeys, k6 scripts, prod compose + nginx, README/runbook, final secure-code-review | Screen: AdminSystem. e2e green; k6 scripts runnable; docs complete |
| M11 | **Roll-call attendance replaces GPS** (`07-roll-call-attendance.md`, ADR-0006) — migrations `m11_roll_call` (delete GPS data; drop devices, room presets, attempts, GPS columns, `OPEN` status, `gps_attendance` flag) + `m11_session_window`; `POST /attendance/roll-calls`, roster, CSV preview + template; Take attendance page (Roll call \| Import CSV); remove student `/attend` flow, projector, room presets, device binding, location retention job, attendance-submit KPI; appeal reasons `MARKED_WRONG/LATE/MEDICAL/NETWORK/OTHER`; dashboards show roll-call / CSV / meeting counts and the student's mark | Screen: TakeAttendance (`/faculty/attendance/new`). `attendance.int-spec` rewritten for roll call + CSV; `meeting-attendance.int-spec` unchanged and green; e2e roll-call and CSV-import journeys; k6 `roll-call-burst.js` replaces `attendance-burst.js`; docs 01–06, runbook, README |

Order rationale: M1–M2 create the users/units every other feature depends on; M3 is the core story and is built before the less critical modules (its GPS parts were replaced by teacher roll call in M11); canvas (M7) precedes meeting attendance (M8) because the recap uses canvas replay; dashboards (M9) come last because they aggregate everything.

## Test strategy
| Level | Tool | What |
|---|---|---|
| Unit | Jest (api, packages), Vitest (web) | canvas-core (full mode × action × ownership matrix, STALE, BAD_AUTHOR), meeting engine, announcement targeting, attendance maths (classesNeeded/canMiss), email pattern parsing, ERP CSV builder |
| Integration | Jest + Supertest against Postgres/Redis test DB (docker) | auth flows, scope checks (teacher of A cannot touch B), roll call + CSV import rules (roster coverage, time window, audit, notices), finalize locks, idempotent chat send, roster import, webhook signature |
| Realtime | socket.io-client in Jest | chat ack/sync, canvas revert/ack, attendance live counts |
| E2E | Playwright | sign-up → onboarding; roll call → review → finalize → CSV (M11); CSV import → preview → save & finalize (M11); chat send/receive across two browsers; announcement post → ack; canvas permission revert |
| Load | k6 (scripts provided, run manually) | roll-call save burst (200 saves in ~1 min, M11), chat 120 msg/s, canvas room 60 users |

We only report numbers that were actually measured.

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Scope is very large (46 screens, 13 modules) | High | High | Core engines first; vertical slices; PROGRESS.md keeps status honest; Could items cut first |
| LiveKit in Docker on Windows (UDP/ICE) | Medium | Medium | `--dev` mode, `node_ip` 127.0.0.1, TCP fallback; chat/canvas/attendance don't depend on it |
| Excalidraw API changes / bundle size | Medium | Medium | Pin exact version; single wrapper folder; lazy-load |
| ~~Indoor GPS noise during demos~~ | — | — | Superseded by M11 (no GPS) |
| Proxy attendance no longer prevented technically (M11) | Medium | Medium | Accepted trade-off: the teacher marks; edits audited; students appeal |
| Concurrency bugs (seq, canvas CAS) | Medium | High | DB row locks / advisory locks / Lua CAS + concurrency tests |
| Windows native deps (argon2, sharp) | Low | Medium | `@node-rs/argon2` prebuilt; thumbnails optional |
| Email pattern differs from real GEHU addresses | Medium | High | Patterns are policy-configurable + tester on Policies screen |
