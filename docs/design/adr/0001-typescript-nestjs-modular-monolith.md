# 0001. TypeScript + NestJS modular monolith (not FastAPI, not microservices)
- Status: Proposed
- Date: 2026-10-22

## Context
- The project spec (`docs/nextwave.md` §10, §15) mandates TypeScript everywhere, NestJS, Socket.IO and shared Zod schemas.
- Two pieces of core logic must run identically on client and server: the **canvas permission/version rules** (`canvas-core`) and the **request schemas** (Zod). The client uses them for instant hints ("you can't edit this"), the server is the real guard. One language makes "they never disagree" true by construction.
- Capacity (§8): ~6,000 concurrent sockets, ~120 chat msg/s peak, ~50 attendance req/s burst. That is Tier 1–2: one codebase, 2–3 instances.
- The author's personal default stack is FastAPI; project requirements override it.

## Decision
- One NestJS application (`apps/api`) split into modules (auth, users, org, chat, media, announcements, attendance, meetings, canvas, notifications, reports, admin, audit, realtime).
- The same codebase starts in two modes: `main.ts` (HTTP + WebSocket) and `main.worker.ts` (BullMQ processors only). No separate worker repo.
- Shared code in `packages/shared` (Zod schemas, types, socket event names, constants) and `packages/canvas-core` (pure permission + version + action-detection functions), both consumed by `apps/web` and `apps/api`.

## Alternatives considered
| Option | Pros | Cons |
|---|---|---|
| FastAPI + React | Author's default; great typing with Pydantic | Canvas rules and schemas written twice (Python + TS) → drift risk exactly where correctness matters most |
| Express + TS | Smaller, simpler | No module/DI structure; gateway + guards hand-rolled |
| Microservices | Independent scaling | Network failures, distributed transactions, deploy overhead — not justified at ~6k sockets |

## Consequences
- Easier: shared types end to end, one deploy unit, one test runner style.
- Harder: a crash in one module takes down that instance → run ≥2 instances + `/health` in production.
- Watch: keep modules talking through service classes only (no cross-module repository access) so chat/canvas can be split out later (§11.3).
