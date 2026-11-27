# NextWave — Architecture

## Capacity estimate (from `docs/nextwave.md` §8, re-checked)
| Load | Arithmetic | Result |
|---|---|---|
| Concurrent sockets | 20,000 users × 30 % online | ~6,000 |
| Chat writes | 20,000 × 50 msg/day ÷ 86,400 | ~12 msg/s avg, ~120 msg/s peak (×10) |
| Chat storage | 1 M msg/day × ~1 KB | ~1 GB/day → ~365 GB/yr (+ indexes); partition `messages` by month later |
| Roll-call save burst (M11) | start of a period: 200 roll-call saves in ~60 s, each one transaction with ~60 marks + audit row + absent notices (k6 `roll-call-burst.js`) | ~3–4 saves/s ≈ ~200 record rows/s; target save p95 < 500 ms (replaces the GPS 6,000-submits-in-2-min burst) |
| Canvas | ≤ 20 msg/s/user × 60 drawers (worst case, one room) | ≤ 1,200 small msgs/s per room; typical ≪ 100 |
| Meetings | 30 rooms × 60 people | 1,800 media participants → separate SFU |

**Scale tier: 1 → 2.** Request rates are Tier 1 (tens–low hundreds RPS), but 6,000 persistent sockets + the 99.5 % class-hours target justify **2–3 stateless API instances** behind Nginx, which in turn requires a shared pub/sub (Redis). Everything else stays Tier 1: one Postgres, one Redis, no microservices, no read replicas, no CDN (single campus).

## Architecture diagram
```mermaid
flowchart TB
  subgraph Clients
    W[Web app - React + Vite PWA<br/>desktop + mobile-web routes]
  end
  NGX[Nginx - TLS, WS upgrade, sticky by cookie]
  subgraph API["NestJS API x2-3 (same image)"]
    HTTP[REST controllers]
    GW[Socket.IO gateway]
    MODS[modules: auth users org chat media announcements attendance meetings canvas notifications reports admin audit]
  end
  WK[Worker - same codebase, main.worker.ts<br/>BullMQ processors]
  PG[(PostgreSQL 16)]
  RD[(Redis 7<br/>socket adapter, canvas live board,<br/>rate limits, queues)]
  S3[(S3-compatible (SeaweedFS dev)<br/>media, snapshots, exports)]
  LK[LiveKit SFU + built-in TURN]
  SMTP[SMTP - Mailpit in dev]
  WP[Web Push - VAPID]

  W -->|HTTPS + WSS| NGX --> HTTP & GW
  W <-.->|WebRTC media| LK
  W -->|presigned PUT/GET| S3
  API --> PG & RD & S3
  API -->|room admin, tokens| LK
  LK -->|webhooks join/leave, signed| HTTP
  API -->|enqueue| RD
  WK --> PG & RD & S3
  WK --> SMTP & WP
```

## Components
| Component | Technology | Responsibility | Justification |
|---|---|---|---|
| Web | React 18 + TS + Vite + Tailwind 4, React Router, TanStack Query, Zod, socket.io-client | All 46 screens; phone screens as responsive routes; PWA manifest | Spec §10; dashboards/tools → SPA (no SEO need) |
| API | NestJS 11 + Prisma + Socket.IO | REST + realtime, all business rules | ADR-0001 |
| Worker | Same NestJS codebase, BullMQ | Meeting presence-check deadline, push/email fan-out, canvas flush/snapshot, retention purge (chat, canvas), cleanup, mute expiry, roster commit, backups (M11: GPS session close and location purge removed) | Work that must survive restarts / retries (spec §11.2) |
| PostgreSQL | 16 | Source of truth; transactions for attendance; JSONB for canvas elements & policies | Relational data, strong consistency |
| Redis | 7 | Socket.IO adapter (multi-instance fan-out), canvas live board + atomic seq, rate limits & OTP lockouts, BullMQ | Required by ≥2 instances + canvas atomicity — measured need, not "cache for speed" |
| Object storage | SeaweedFS S3 gateway (dev) / any S3-compatible | Chat/announcement media, canvas snapshots, exports | Keeps 25 MB files out of DB; presigned URLs offload API |
| LiveKit | livekit-server (Docker) | Audio/video/screen share, room permissions, webhooks | Building an SFU is out of scope (spec non-goal) |
| Email | Nodemailer → SMTP (Mailpit locally) | OTP + approval emails | Required by email-OTP auth (ADR-0004) |
| Push | `web-push` (VAPID) | Browser push for absent notices, announcements, meetings | No third-party account needed |
| Nginx | prod compose only | TLS, WS upgrade, cookie stickiness, `/health` checks | ≥2 instances |

Not included (scale-up path): Prometheus/Grafana stack (we expose `/metrics` now), CDN, read replicas, message partitioning, Kafka, k8s.

## Key flows

### 1. Roll call / CSV import (core, M11 — replaces GPS attendance; see `07-roll-call-attendance.md`)
```mermaid
sequenceDiagram
  participant T as Teacher (web)
  participant API
  participant DB as Postgres
  T->>API: GET /attendance/roll-calls/roster?sectionId&subjectId
  API->>API: assert teaching assignment (section, subject) else 404
  API-->>T: active roster + roll calls already taken today (UI warns)
  alt CSV import
    T->>API: POST /attendance/csv-import/preview (multipart file, sectionId, subjectId)
    API-->>T: matched marks, problems, roster students missing from the file (nothing saved)
  end
  T->>API: POST /attendance/roll-calls {sectionId, subjectId, classAt?, source ROLL_CALL|CSV_IMPORT, fileName?, marks[], finalize?}
  API->>API: classAt not future (5 min skew), ≤ 14 days back; marks = every active roster student exactly once (else 422)
  API->>DB: tx: insert session (REVIEW or FINAL, opens_at = closes_at = classAt) + one record per student (decided_by TEACHER, reason ROLL_CALL|CSV_IMPORT) + audit row
  API-->>T: {id, status, counts}
  API->>API: notify absent students (kind attendance_absent, one per student)
  T->>API: PATCH records (note required) → audit in same tx
  T->>API: POST finalize → FINAL (locked)
```
No open window, timers, jobs or student action: the CSV preview only parses and matches, and confirming sends the same marks to the same create endpoint.

### 2. Canvas update (ADR-0002)
Client sends changed elements (50 ms throttle) → gateway loads stored copy from Redis → `canvas-core.decide()` per element → accepted ones are written with a Lua compare-and-set (`expectedVersion` must still match; returns new `seq` from `INCR`) and appended to a Redis stream → `canvas:update{seq}` to room, `canvas:ack` to sender; rejected ones → `canvas:revert{serverCopies, reason}` to sender + `canvas:rejected` to host. Worker drains the stream to Postgres every ~2 s. Reconnect: `lastSeq` gap < 500 → stream range, else full state.

### 3. Chat send
Client outbox (IndexedDB) → `chat:send{clientMsgId}` → tx: `UPDATE conversations SET last_seq = last_seq+1 RETURNING last_seq` (row lock serializes seq) + insert message (`UNIQUE(sender_id, client_msg_id)` → on conflict return existing) → `chat:ack` to sender, `chat:new` to `conv:{id}` room → receivers `chat:delivered`/`chat:read` update cursors. Reconnect: `chat:sync{convId: lastSeq}` returns missed messages in seq order.

### 4. Meeting join + attendance
`POST /meetings/:id/join-token` checks access (section/course/org/invite, not banned) → LiveKit token with identity = user id, `canPublish` per role/policy. LiveKit webhooks (signature-verified) write JOIN/LEAVE events. "Take attendance" → snapshot of connected identities (LiveKit RoomService list, webhook state fallback) → optional presence check broadcast with server deadline → after deadline, `meeting-decision.engine` over roster × snapshot × answers × intervals → MEETING-mode attendance session in REVIEW → same review/finalize/CSV as roll call.

## Cross-cutting concerns
- **AuthN:** email + password (argon2id) → access JWT (15 min, in memory) + refresh token (opaque, hashed in DB, HttpOnly SameSite=Lax cookie, rotated on every use; reuse of a rotated token revokes the whole family). Socket auth = access JWT in handshake, re-validated on reconnect.
- **AuthZ:** global guard → role check (`@Roles`) → **scope check in services** (`OrgScopeService.teaches(userId, sectionId)`, `headOf(userId, courseId)`, `isMember(conv)`, `canPost(unit)`). IDs for "who am I" only from the token. Capability gate for mismatch accounts (`attendance` blocked).
- **Validation:** Zod schemas from `packages/shared` on every REST body and socket payload (Nest pipe + gateway wrapper).
- **Consistency:** Postgres transactions for attendance, chat seq, finalize, imports; audit rows written inside the same transaction as the change.
- **Idempotency:** chat `clientMsgId`; attendance finalize via conditional updates; webhook event ids de-duplicated; BullMQ jobIds deterministic.
- **Failure handling:** LiveKit down → chat/canvas/attendance unaffected; worker down → queued jobs resume (roll call needs no worker); Redis down → API readiness fails (sockets, rate limits depend on it) — health reports it; DB slow → Prisma pool + statement timeouts, UI shows "saving…".
- **Observability:** pino JSON logs with request id; `/health` (liveness) and `/health/ready` (PG, Redis, S3, LiveKit); `/metrics` (prom-client: HTTP latency histogram, socket count, chat send / canvas op latency, canvas decisions, chat messages, retention rows; the attendance-submit metric was removed in M11). Admin › System reads per-copy heartbeats in Redis (CPU, sockets, 15-minute rolling p95) rather than Prometheus, so it works without a monitoring stack (M10).
- **Security & privacy:** Helmet, CORS allow-list, CSRF protection on cookie endpoints (refresh/logout use SameSite + origin check), rate limits (Redis sliding window), uploads: presigned with size + content-type conditions, magic-byte sniff in worker, never served inline as HTML; attendance CSV import ≤ 2 MB / ≤ 1,000 rows, parsed in memory, never stored; no secrets in repo (`.env.example` only).

## Scale-up path
| Trigger (measured) | Change |
|---|---|
| `messages` > ~200 GB or slow seq scans | Monthly partitioning; archive old partitions |
| Announcement feed p95 > 200 ms | Fan-out on write for large targets |
| Socket count > ~10k per instance or CPU > 70 % | More API instances; split realtime gateway into its own deployment |
| Canvas rooms > 50 concurrent busy | Dedicated canvas service, shard by board id |
| Multiple universities | Enforce `org_id` scoping in every query (column already present) |
