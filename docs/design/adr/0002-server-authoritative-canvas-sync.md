# 0002. Excalidraw drawing + our own server-authoritative sync
- Status: Proposed
- Date: 2026-10-22

## Context
- FR-33..39a: every element has an owner, three permission modes, host-only clear with undo, soft delete + restore, rule-breaking changes reverted.
- `@excalidraw/excalidraw` ships drawing tools but **no** collaboration. The official `excalidraw-room` server is end-to-end encrypted → the server cannot read elements → cannot enforce owners or modes.

## Decision
- Client: `<Excalidraw/>` (one pinned exact version, lazy-loaded on meeting pages only) inside a single wrapper folder.
- Sync: client sends only elements whose `version` grew (throttled 50 ms) over Socket.IO; server is the single judge.
- Server, per element: blocked? → new element (mode allows create, `customData.authorId == actor`)? → `incoming.version > stored.version` else STALE → owner immutable → derive action (CREATE/UPDATE/DELETE/RESTORE) → permission table → accept (Redis `INCR` seq, store, log, broadcast) or `canvas:revert` with the server copy.
- The decision function lives in `packages/canvas-core` as a pure function; the gateway only loads state, calls it, and applies the result.
- Redis holds the live board (`canvas:{id}:elements` hash, `canvas:{id}:seq` counter); the worker flushes to Postgres (`canvas_elements`, `canvas_changes`) every ~2 s and at meeting end.

## Alternatives considered
| Option | Pros | Cons |
|---|---|---|
| CRDT (Yjs) | Offline edits, no conflicts | Every client merges → no single place to reject an unauthorised change; ownership becomes advisory |
| excalidraw-room | Ready-made | E2E encrypted; server blind to content → cannot meet FR-34..36 |
| Canvas from zero | Full control | Months of tool work that is not the PBL contribution |

## Consequences
- First-writer-wins on concurrent edits; the loser sees `STALE` and the winner's copy. All screens converge.
- Every accepted change has a `seq` + actor → activity list, catch-up after reconnect, replay all come from one log.
- Excalidraw bundle is large → lazy load; its prop names change between versions → exact version pin + wrapper.
