# NextWave runbook

Operating NextWave in production: one VM running Docker Compose (02-architecture "Tier 1").
Everything here assumes the repo is checked out on the VM and commands run from its root.

```
Internet ──443──▶ nginx ──▶ api (REST + Socket.IO) ──▶ postgres, redis, s3 (SeaweedFS), livekit
                    │                ▲
                    ├─ files.* ─▶ s3 │ worker (BullMQ: presence checks, pushes, canvas flush,
                    └─ rtc.*  ─▶ livekit      retention, backups, restore tests)
UDP 7882 / TCP 7881 ──────────────▶ livekit (media)
```

## 1. First deploy

1. DNS: `APP_DOMAIN`, `FILES_DOMAIN`, `RTC_DOMAIN` → the VM. Firewall: 80, 443, 7881/tcp, 7882/udp.
2. Certificates for the three names in `infra/certs/` (`fullchain.pem`, `privkey.pem`), from
   the university CA or Let's Encrypt (certbot webroot at `/var/www/certbot`, which nginx serves on :80).
3. Settings: `cp infra/prod.env.example infra/prod.env`, fill every value, `chmod 600 infra/prod.env`.
   The API refuses to start with the `change-me` secrets or with `COOKIE_SECURE=false`.
4. Start:

   ```bash
   docker compose -f infra/compose.prod.yml --env-file infra/prod.env up -d --build
   ```

   `migrate` applies Prisma migrations once, then `api`, `worker`, `nginx` start in that order.
5. Check: `infra/scripts/smoke.sh https://$APP_DOMAIN`. Then sign in as the admin and open
   **Admin › System**: every tile green, the worker shows "1 copy".
6. Load the real roster (Admin › Roster import). Do **not** run the dev seed in production.

## 2. Deploying a new version

```bash
git pull
docker compose -f infra/compose.prod.yml --env-file infra/prod.env up -d --build
infra/scripts/smoke.sh https://$APP_DOMAIN
```

Migrations run first; a failed migration stops the rollout (API keeps the old container).
Best outside class hours (Mon–Sat 08:00–18:00): open sockets reconnect, and a roll call is a single
request (a save that fails during the restart can simply be retried; nothing is half-written).
Meeting presence checks in progress keep their server-side deadlines.
Rollback: check out the previous tag and run the same command (migrations are additive by policy).

**M11 exception (one-off):** migration `20261022130000_m11_roll_call` is destructive by decision: it
deletes every GPS attendance session (with its records and appeals), room presets and device
records and drops their tables. Press **Back up now** on Admin › System (or wait for a fresh nightly
dump) before deploying M11; rolling back past it means restoring that dump (§6).

## 3. Health and monitoring

| Where | What |
|---|---|
| Admin › System | KPIs (online, p95 chat/canvas vs targets, class-hours uptime), service tiles, jobs (waiting / done·1 h / failed, Retry / See), backups, feature switches. Refreshes every 10 s. |
| `GET /api/v1/health` | liveness (process up) |
| `GET /api/v1/health/ready` | readiness: 503 if Postgres or Redis is down (storage/LiveKit reported, not fatal) |
| `api:3000/metrics` | Prometheus format (internal network only; nginx returns 404 outside). Optional `METRICS_TOKEN` bearer. |
| `docker compose … logs -f api worker` | JSON logs (request id, method, path, status; never bodies, tokens or cookies) |

Grafana/Prometheus are not part of the launch stack (right-sized for one VM). When added, set
`GRAFANA_URL` and the "Open Grafana" button appears on Admin › System.

**Uptime · class hours**: the worker probes once a minute, Mon–Sat 08:00–18:00 IST: "up" = at
least one API copy sent a heartbeat in the last 30 s and Postgres answers. Counted per IST month
in Redis. If the worker itself is down there are no samples (the Worker tile turns red instead).

## 4. Feature switches (kill switches) (M11: GPS attendance switch removed)

Admin › System or Admin › Audit log. Turning one off is audited and takes effect within 5 s:

| Switch | Off means |
|---|---|
| Chat | sending refused with “Chat is switched off by the admin right now.” (reading still works) |
| Shared canvas | joining the board and every change refused; recaps and replays stay readable |
| Meeting attendance | taking attendance in meetings refused (the call itself continues) |
| Push notifications | pushes skipped; in-app notifications still arrive |

There is no switch for video itself: LiveKit trouble shows the amber banner "Video is slow. Chat
and canvas keep working…", and those features keep working because they do not depend on LiveKit.

## 5. Background jobs (M11: session-close and location-purge jobs removed)

All jobs are idempotent (safe to retry). Schedules are in campus time (Asia/Kolkata):

| Job | When | Does |
|---|---|---|
| Delete old chat | 02:40 daily | deletes messages older than `retention.chatMessages`; audited |
| Delete old canvas boards | 02:50 daily | deletes boards of meetings that ended more than 6 months (or 1 year) ago, with snapshot files; audited |
| Database backup | 03:00 daily | `pg_dump -Fc` → `BACKUP_S3_BUCKET`, keeps the newest 14 |
| Restore test | 04:00 on the 1st | restores the newest dump into a scratch database, checks it, drops it |
| Clean up uploads and sign-ins | :15 hourly | uploads never finished, chat files no message uses, expired codes/sessions (7-day grace) |
| End expired mutes | every 15 min | clears moderator mutes and notification mutes that ran out |

**Failed jobs**: the Jobs table shows them in red. *See* lists the failure reasons (never job
data, which can hold personal data). *Retry* re-queues them for jobs that are safe to repeat.
A job failing repeatedly usually means a dependency is down; check the service tiles first.

## 6. Backups and restore

- Nightly logical dumps go to `BACKUP_S3_BUCKET` on the same SeaweedFS by default. **That alone is
  not a backup of the VM.** Replicate the bucket off the machine (e.g. `rclone sync` to university
  storage nightly, or point the bucket at an off-site S3) and keep it private: dumps contain
  every user's personal data. Encrypt at rest where the target supports it.
- Admin › System shows the last backup and the last restore test (amber after 30 days, red if
  it failed). *Run restore test* and *Back up now* queue the same jobs on demand.
- **Restoring the live database** (disaster only):

  ```bash
  infra/scripts/restore-from-backup.sh            # lists dumps
  infra/scripts/restore-from-backup.sh db/2026/10/nextwave-20261022T213000Z.dump
  ```

  It stops api/worker/nginx, asks you to type the database name, restores with `--clean`, runs
  migrations, and starts everything again. Uploaded files live in the `s3data` volume, which a
  database dump does not cover: back that volume up with the VM's disk snapshots.

## 7. Rate limits (M10 audit)

Per user / per account in Redis (sliding windows). There are **no per-IP limits at nginx**: the
whole campus Wi-Fi arrives from a few NAT addresses, so an IP limit would lock out a lecture hall.
The only IP-keyed limits are on unauthenticated flows, set high for that reason.

| Area | Limit |
|---|---|
| Sign-in | 600/min per IP; account lockout after 5 failures for 15 min (policy) |
| Sign-up, password reset | 300/h per IP; OTP: 60 s resend cooldown, limited attempts per code |
| Password change | 5/h per user |
| Roll call / CSV import (M11) | no separate rate limit (teacher-only, assignment-checked); CSV file ≤ 2 MB / ≤ 1,000 rows; the template download counts toward CSV exports |
| Chat send | `chat.rate_limit_per_min` (30 or 60) per user; new DMs 60/h, reports 20/h |
| Uploads | 60/h per user; type/size checked again after upload |
| Announcements | 20 posts/h per author |
| Meetings | create 20/h, join 30/min, hand raise 20/min, presence answer 10/min per user |
| Canvas | 20 updates/s and pointer rate per user; join 30/min per user (M10) |
| CSV exports (all) | 20 per 10 min per user (M10) |
| Warn below limit | 20/h per user (M10); repeat warnings deduplicated per student per day |
| Admin › System actions | backup / restore test refused while one is running |

## 8. Common incidents

| Symptom | Check | Fix |
|---|---|---|
| Everyone signed out / 401s | API logs; `JWT_ACCESS_SECRET` changed? | keep secrets stable; users sign in again |
| Teacher's roll call refused: "Mark every student in the section (N not marked)" | the section roster changed after the page loaded (roster import, approval) | reload the Take attendance page and save again; the marks must cover every active roster student exactly once |
| Video fails, chat fine | LiveKit tile; UDP 7882 open? | restart `livekit`; meetings recover on rejoin |
| Camera/mic/screen "on" but nothing arrives; people rejoin every ~15 s | browser console `NegotiationError: negotiation timed out` or `v1 RTC path not found`; LiveKit log `CLIENT_REQUEST_LEAVE` repeating | the LiveKit server is older than the browser SDK (`livekit-client` in apps/web). Keep them paired: server **v1.13.x** for SDK 2.22. Upgrading the SDK means upgrading the image too |
| Video choppy / high delay | LiveKit log `ICT_TCP` (media fell back to TCP) | open UDP 7882 on the firewall; on networks that block UDP, add TURN on 443 (see below) |
| Uploads fail | File storage tile; `FILES_DOMAIN` certificate | restart `s3`; check disk space |
| Postgres slow | PostgreSQL tile latency; `log_min_duration_statement` (500 ms) entries | find the slow query in logs |
| Disk full | `df -h`; old dumps are pruned to 14 | grow the disk; check `s3data` |

### Video on restrictive networks
LiveKit sends media over UDP 7882 (fast) and falls back to TCP 7881. Campus or home firewalls
that allow only 443 need TURN/TLS: enable LiveKit's built-in TURN (`turn.enabled`, `tls_port: 443`
on a separate IP or `turn.domain` with its own certificate) before rolling out to students.
LiveKit's API secret must be at least 32 characters (the server refuses to start otherwise; the
API also refuses at boot).

## 9. Load and end-to-end tests

- Playwright journeys (`apps/web/e2e`): `npm run test:e2e -w @nextwave/web` with the dev infra
  up. They use their own `nextwave_e2e` database and API on :3100, never the dev data.
- k6 scenarios: see [`load-tests/README.md`](../load-tests/README.md). Run them against staging
  before term starts.
