# Load tests (k6)

Three scenarios from the test plan (05-implementation-plan "Load"). They run **manually** against a
staging copy — never against production. They create attendance sessions, messages and a meeting.

| Script | What it does | Target (02-architecture NFRs) |
|---|---|---|
| `roll-call-burst.js` | At the start of a period the teachers save roll calls together (one mark per roster student each), ramping to a peak arrival rate | 200 saves in ~1 min, save p95 < 500 ms, < 1 % errors |
| `chat.js` | Students hold a Socket.IO connection and send in their section chat every `PACE_S` (≥ 2 s: the chat limit is 30/min/user) | 120 msg/s overall, send → ack p95 < 300 ms |
| `canvas-room.js` | One live section meeting; every student joins the board and moves their own rectangle every `PACE_MS` | 60 people per room, update → ack p95 < 150 ms |

## Run

1. A students file (email,section_id) from the database you test against. It goes to
   `load-tests/data/` (git-ignored):

   ```bash
   cd apps/api && npx dotenv -e ../../.env -- tsx ../../load-tests/tools/export-students.ts
   ```

2. k6 (installed, or the official image). `PASSWORD` is the test accounts' password (for the
   dev seed: `DEMO_PASSWORD` in `apps/api/prisma/seed.ts`):

   ```bash
   docker run --rm -v "$PWD/load-tests:/scripts" -w /scripts -e BASE_URL=http://host.docker.internal:3000 -e PASSWORD=… grafana/k6:0.57.0 run roll-call-burst.js
   ```

   Knobs: `SAVES`, `PEAK_RPS`, `ABSENT_PCT`, `TEACHERS` (roll call) · `VUS`, `DURATION_S`, `PACE_S` (chat) ·
   `VUS`, `DURATION_S`, `PACE_MS`, `TEACHER` (canvas) · `LOGIN_GAP_S` (setup pacing).

## Things to know

- **Logins are rate limited per IP (600/min).** Setup logs everyone in first, paced under that
  limit, and access tokens live 15 minutes. One load generator therefore tops out around
  6,000 students per run; for more, use several generators (different IPs).
- **The roll-call burst leaves its sessions in review** (there is no delete endpoint, by design),
  so run it against a throwaway copy such as `nextwave_e2e`. The canvas run ends its meeting.
- The roll-call burst needs no students file: it reads each class roster through the API.

## Last results (M10, 2026-10-22)

Dev laptop (Windows, Postgres/Redis in Docker Desktop, API via `nest start`, isolated
`nextwave_e2e` database). This is not production hardware, so treat the numbers as a smoke test
of the scripts and a relative signal, not capacity.

| Run | Result |
|---|---|
| Attendance burst (GPS, removed in M11), 150 students | 149/150 accepted, submit p95 **46 ms** ✓ — superseded by `roll-call-burst.js` (below) |
| Canvas room, 40 people × 1 update/s, 20 s | 760/760 accepted, ack p95 **65 ms** ✓, ~1,270 broadcasts/s |
| Chat, 1 sender | ack p95 **19 ms** ✓ |
| Chat, 40 senders **in one section chat**, 12 msg/s, 20 s | 280/280 stored, ack p95 **377 ms** ✗ (518 ms before the M10 lock change) |

The single-room chat case is the worst case by design: every message in one conversation takes
that conversation's row lock for its sequence number, and fans out to all 40 sockets. M10
shortened the lock to three statements (seq bump → insert → read marker). Re-run this on
Linux staging before launch; if a single room still misses 300 ms there, the next step is
assigning `seq` from a Redis counter (INCR) instead of the row lock.

## Roll-call burst (M11, 2026-10-22)

Same laptop and isolated `nextwave_e2e` stack (fresh reset + seed; e2e API on :3100, no worker, so
the absent notices stay queued). 2 teachers, 5 classes, ~57 students per class, so every save writes
~57 marks plus an audit row and the absent notices in one transaction.

| Run | Result |
|---|---|
| Target: 200 saves, peak 5/s (~55 s) | **200/200** saved, 0 failed, save p95 **97 ms** ✓ (median 77 ms, max 135 ms) |
| Headroom: 1,200 saves, peak 30/s (~55 s) | **1,200/1,200** saved, 0 failed, save p95 **91 ms** ✓ (median 74 ms, max 135 ms) |

Latency did not grow with the arrival rate (at most 3 requests in flight), so the save path is far
from its limit here. Re-run on Linux staging with production-sized sections before launch. The
first attempt stopped at 184/200 because the ramp stages under-delivered; the hold now accounts
for the ramps (fixed in the script).
