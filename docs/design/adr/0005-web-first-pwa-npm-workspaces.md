# 0005. Web-first PWA (no native app yet) and npm workspaces monorepo
- Status: Proposed
- Date: 2026-10-22

## Context
- Spec §9 recommends web first, React Native (Expo) in Phase 2 for mock-location/BLE checks.
- Five UI screens are 390 px phone frames (student attendance flow) inside an otherwise desktop web app. *(M11: that GPS phone flow was removed — ADR-0006.)*
- Dev machines: Windows, Node 24, Docker Desktop; pnpm not installed.

## Decision
- One React + Vite app, responsive, installable as a PWA (manifest + service worker for Web Push). *(M11: the `/attend` phone routes and mobile shell were removed with GPS attendance.)*
- No native app in this release. *(M11: the `MOCK_LOCATION` engine rule was removed with the GPS decision engine.)*
- Monorepo with **npm workspaces** (`apps/api`, `apps/web`, `packages/shared`, `packages/canvas-core`). Spec suggested pnpm; npm avoids installing extra tooling and Prisma/pnpm symlink issues on Windows. Exact versions pinned in each `package.json`.

## Alternatives considered
| Option | Pros | Cons |
|---|---|---|
| Expo app now | Mock-location detection, better GPS control | Second front end doubles UI work; not needed to prove the core logic |
| pnpm workspaces | Faster, strict deps | Extra global tool; occasional Windows symlink friction |

## Consequences
- iPhone web limits (push, background) are accepted and documented as honest limits.
- ~~Browser geolocation cannot detect fake GPS → rotating code + teacher review carry that risk (spec §19).~~ Superseded by ADR-0006 (M11): no location is used; the teacher marks attendance.
