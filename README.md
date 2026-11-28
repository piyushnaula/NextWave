# NextWave

Campus communication and smart attendance platform for Graphic Era Hill University (PBL project).
Chat, targeted announcements, online classes with an accountable shared canvas, and **teacher-led attendance**:
roll call in the app or a CSV import for classroom classes, presence checks for online classes, with review,
finalize, ERP CSV export and student appeals. (GPS attendance and device binding were removed in M11 —
see [`docs/design/07-roll-call-attendance.md`](docs/design/07-roll-call-attendance.md).)

**Accounts:** students sign up with their university email (roster match or admin approval). Faculty, heads
and office staff never sign up: an admin adds them under Admin › Users › **Add staff** and hands over the email
and a temporary password, which must be replaced at first sign-in. A student account can never be given a staff
role, and the reverse ([`docs/design/09-staff-accounts.md`](docs/design/09-staff-accounts.md)).

- System design: [`docs/nextwave.md`](docs/nextwave.md)
- Build design docs + ADRs: [`docs/design/`](docs/design/)
- Progress tracker: [`docs/PROGRESS.md`](docs/PROGRESS.md)
- Operations runbook (deploy, backups, jobs, incidents): [`docs/runbook.md`](docs/runbook.md)

## Stack
TypeScript everywhere · React 18 + Vite + Tailwind 4 (web) · NestJS 11 + Prisma 6 + Socket.IO (API) · BullMQ worker ·
PostgreSQL 16 · Redis 7 · S3-compatible storage (SeaweedFS locally) · LiveKit (video) · Excalidraw (canvas).

```
apps/api        NestJS API (main.ts) + BullMQ worker (main.worker.ts), Prisma schema/migrations/seed
apps/web        React web app (responsive; installable PWA for Web Push)
packages/shared Zod schemas, enums, policies, attendance maths, socket event names
packages/canvas-core  pure canvas permission/version rules used by both API and web
infra/          docker-compose.yml (local services), compose.prod.yml + nginx + scripts (production)
load-tests/     k6 scenarios: roll-call save burst, chat, canvas room
```

## Quick start (local)
Prerequisites: Node ≥ 22.12, Docker Desktop.

```bash
cp .env.example .env
```
```bash
npm install
```
```bash
npm run infra:up
```
```bash
npm run db:migrate
```
```bash
npm run db:seed
```
```bash
npm run dev
```

Then open http://localhost:5173. Local services:

| Service | URL |
|---|---|
| Web app | http://localhost:5173 |
| API | http://localhost:3000/api/v1 (health: `/api/v1/health/ready`, metrics: `/metrics`) |
| Mailpit (OTP emails) | http://localhost:8025 |
| S3 (SeaweedFS) | http://localhost:9000 |
| LiveKit | ws://localhost:7880 |

**Two ways to fill the dev database:**
- **Clean start (current dev DB):** only the GEHU university node and four real accounts — admin
  `piyush.admin@gehu.ac.in`, student `piyushnaula.230111547@gehu.ac.in`, faculty `meera.joshi@gehu.ac.in`,
  head `rakesh.bisht@gehu.ac.in`. Passwords come from `BOOTSTRAP_ADMIN_PASSWORD` / `BOOTSTRAP_USER_PASSWORD` in `.env`
  (see `.env.example`). The admin then builds courses, sections and subjects in Admin › Org structure.
  `npm run db:bootstrap -w @nextwave/api -- --wipe` empties the database first (migrations and backup history are kept).
- **Demo data:** `npm run db:seed` on an empty database (or `db:reset`, which drops everything) creates a GEHU org with
  B.Tech CSE 2023 (A, B, C) and 2024 (A, B), ~250 people and 8 weeks of history; every account shares the password in
  `apps/api/prisma/seed.ts` (`DEMO_PASSWORD`). The e2e run uses this seed on its own `nextwave_e2e` database. With
  `VITE_DEMO=1` the sign-in page shows "Preview as" chips that fill a demo email.

## Tests
```bash
npm test
```
- Unit tests: `packages/*` (attendance maths, email parsing, canvas rules) and `apps/api/src/**/*.spec.ts`.
- Integration tests: `apps/api/test/*.int-spec.ts` run against the `nextwave_test` database and Redis DB 1 (infra must be up).
- End-to-end (Playwright, 6 journeys: sign-up → onboarding, roll call → review → finalize → CSV, CSV import → preview → save & finalize, chat, must-acknowledge notice, canvas permission revert). They start their own API (:3100) and web (:5174) on a separate `nextwave_e2e` database, so dev data is untouched. Needs the infra up (Mailpit and LiveKit included):

  ```bash
  npx playwright install chromium
  ```
  ```bash
  npm run test:e2e
  ```
  Or use an installed browser: `PW_CHANNEL=msedge` (or `chrome`).
- Load tests (k6, run manually against staging): see [`load-tests/README.md`](load-tests/README.md).

## Production
Docker Compose on one VM: `infra/compose.prod.yml` (Postgres, Redis, SeaweedFS, migrate, API, worker, LiveKit, Nginx with TLS + CSP).
Copy `infra/prod.env.example` to `infra/prod.env`, fill it in, then follow [`docs/runbook.md`](docs/runbook.md).
Nightly backups and monthly restore tests run in the worker; Admin › System shows health, jobs, backups and the kill switches.

## Security notes
- Never commit `.env`; only `.env.example` (dev values) is tracked.
- `/metrics` is never exposed publicly: Nginx returns 404 for it; set `METRICS_TOKEN` if a scraper is outside the private network.
- Database dumps contain all personal data: keep the backup bucket private and replicate it off the VM (runbook §6).
