# Fix status for the 27 Nov 2026 code review

Companion to [`2026-11-27-code-review.md`](2026-11-27-code-review.md). Ids are the ones used there.

**Verified by tests** = an automated test that fails without the fix now passes.
**Code only** = fixed and typechecked, but the behaviour needs a browser, two people in a live class,
or a production-like setup to confirm. Nothing below was clicked through in a browser.

Test totals after the fixes: API 298, shared 31, canvas-core 53, web 86. Lint and typecheck clean.
Playwright journeys were not run.

## High
| Id | Status | What changed |
|---|---|---|
| H1 reject fails | Verified by tests | Migration `20261127130000_audit_actor_set_null`: the append-only trigger now allows the one update the foreign key makes (actor → NULL, nothing else). |
| H2 OTP brute force | Verified by tests | Wrong tries are counted per email in Redis and survive a new code; the try is reserved before comparing; 8 codes per email per hour; per-network limit on verify. |
| H3 served file type | Verified by tests | Downloads force the verified content type; only PNG/JPEG/GIF/WebP/MP4 open inline; a stored type that differs from the declared one is blocked. |
| H4 overwrite after check | Verified by tests | The file is moved to `media/ready/…` (a key no client has a link for) before it is checked and served. |
| H5 removed from meeting keeps chat | Verified by tests | `removeParticipant` also removes the chat membership and the socket's chat room. |
| H6 roster demotes admin | Verified by tests | The roster never changes an existing account's role; staff rows only add classes / head-of. |
| H7 head scope | Verified by tests | Head authority comes only from headed courses (`isHeadOfSection`, `headedSectionIds`). |
| H8 chat dead after re-login | Verified by tests | `chatEngine.stop()` on session reset; engine state cleared; restart keyed on the socket. |
| H9 secrets not ignored | Checked by hand | `.gitignore` / `.dockerignore` now cover `infra/prod.env`, `infra/certs/`, `*.pem`, nested `.env`. |

## Medium
| Id | Status | Note |
|---|---|---|
| M1 users list paging | Verified by tests | Search and cursor are separate clauses; cursor is validated. |
| M2 block pending | Verified by tests | Blocking a pending sign-up is refused. |
| M3 role change sign-out | Verified by tests | A role change ends every session and socket. |
| M4 head course | Verified by tests | A new course replaces the old one. |
| M5 partial revocation | Code + existing tests | "Keep my session" keeps the whole login family and bumps the token version. Sockets of other sessions are still not dropped (see Deferred). |
| M6 sign-up / reset hijack | Verified by tests | `signup/start` and `password-reset/start` return a `flowId` that `verify` requires. **API contract change.** |
| M7 roster crash-safety | Code only | Undo data saved after every chunk; a failed start is put back; a stalled import can be undone after an hour; undo moves live sockets. Resume-from-checkpoint was not built. |
| M8 email patterns | Verified by tests | Patterns must compile, be anchored, capture the ID (student), and not nest repeats. |
| M9 socket hooks | Code only | Connect / disconnect wrapped; a failure drops that socket instead of the process. |
| M10 duplicate IDs in a file | Verified by tests | Second row with the same enrollment ID is invalid. |
| M11 final lock race | Verified by tests | Edits lock the session row and re-check inside the transaction. |
| M12 sectionId filter | Verified by tests | Combined with the scope using AND. |
| M13 double save | Verified by tests | `requestId` on roll call / CSV save, unique per teacher; the form sends it. |
| M14 student summary cap | Code only | Totals come from a count over all records. |
| M15 recompute vs edit | Code only | Recompute takes the same session row lock as edits. |
| M16 undecided at finalize | Code + existing tests | Finalize refuses while any record is NOT_MARKED. |
| M17 org scoping (attendance) | Code only | Admin attendance reads and unlock are scoped to the admin's organisation. |
| M18 unassigned teacher | Code only | Open sockets leave the chat room too. |
| M19 presence expiry | Code only | "Online" is renewed by the socket heartbeat. |
| M20 add members | Code only | Existing members are untouched and not double-counted. |
| M21 canvas text | Verified by tests | Labels cut by character; NUL and half pairs stripped; finalize survives a failed flush. |
| M26 chat queue | Verified by tests | Flush re-reads the queue and retries with backoff. |
| M27 sync truncation | Verified by tests | Pages until complete, else reloads the thread. |
| M28 below-limit list | Verified by tests | One infinite query; no duplicates. |
| M29 roll call crash | Verified by tests | Marks reconciled with the roster; no refetch on focus. |
| M30 finalize invalidation | Code only | Attendance and dashboard queries refreshed. |
| M31 failed logout | Code only | Retries; on failure stays signed in and says so. |
| M32 refresh errors | Code only | Only a 401 ends the session; start-up retries a few times. |
| M33 push after sign-out | Code only | Subscription removed on sign-out. |
| M34 notification click | Code only | Handled inside the app; never navigates a meeting tab. |
| M35 late-joiner audio | Code only | Audio container owned by the hook. **Needs a live class.** |
| M36 silent disconnect | Code only | "You were disconnected" with Rejoin / Leave. **Needs a live class.** |
| M37 canvas sync | Partly tested | Merge rules are unit-tested; real two-person editing and reconnect **need a live class.** |

## Low
Fixed: L1, L2, L4, L5, L6, L8 (sync limit), L9, L10, L12, L13, L14, L16, L17, L18, L19, L20.

## Deferred, with the reason
| Id | Why not now | What it needs |
|---|---|---|
| M22 canvas size budget | Limits interact with freehand strokes; a wrong number blocks real drawing. | A measured budget, enforced inside the Lua script, tested with a real class. |
| M23 rejected-update flood | Same area as M22. | A per-user cap on logged rejections. |
| M24 end-of-meeting canvas races | Needs lock-ownership changes in the flush worker. | Token lock + status re-check; live test. |
| M25 backups and database role | Changes production infrastructure (new roles, second storage target). Needs your go-ahead. | Non-superuser app role; separate backup endpoint and keys. |
| M5 (rest) | Dropping sockets of other sessions needs per-session socket rooms. | `session:<sid>` rooms, disconnect on revoke. |
| L3 appeals N+1 | Performance only. | Batch the evidence queries. |
| L7 notify before commit | Structural change to how notifications are queued. | Deliver after the transaction resolves. |
| L11 org tree | Archived names stay reserved; a concurrent-move cycle is possible. | Path rewrite on archive; lock on move. |
| L15 compose limits / health | Production compose change. | Memory limits, healthchecks, private health route. |
| Canvas prompt on host view switch | Root cause is on the server. | Serialise canvas join/leave per socket. |

## Behaviour changes to know about
- **API:** `POST /auth/signup/verify` and `/auth/password-reset/verify` now need `flowId` from the matching `start` call.
- **API:** `POST /attendance/roll-calls` accepts `requestId`; the same id returns the first session.
- **API:** meeting host tokens no longer carry `roomAdmin`.
- A role change now signs the person out everywhere.
- Blocking a pending sign-up is refused; reject it instead.
- A meeting attendance session cannot be finalized while a student is undecided.
- An attacker can still stop someone's password reset by requesting codes for their address
  (8 per hour, then a wait). This existed before as the OTP lockout; it is not an account takeover.
