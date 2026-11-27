> **Historical document (M11).** GPS attendance (geofence, rotating code, student phone flow, projector, room presets) and device binding were removed in M11; classroom attendance is now teacher roll call or CSV import. GPS/device content below is kept for history only — see [`07-roll-call-attendance.md`](../07-roll-call-attendance.md) and [ADR-0006](0006-roll-call-replaces-gps.md) for the current design.

# 0003. Trust-aware attendance: pure decision engine + human finalization
- Status: Superseded by ADR-0006
- Date: 2026-10-22

## Context
- GPS indoors is off by 10–50 m, cannot see floors, can be faked; phones can be shared (§12.3).
- Goal: attendance in < 1 minute, teacher always has the final say (FR-24..27), every change audited.

## Decision
- Layers of proof in Phase 1: verified account + section membership, GPS distance with accuracy, **rotating TOTP-style code** (HMAC-SHA256(secret, floor(serverNow/20 s)) → 6 digits; current + previous accepted), device binding per session, teacher review.
- `decision.engine.ts` is a **pure function** `(session, student, submission, context) → {outcome, status, reasonCodes, distanceM}` implementing §12.3 rules in order. Server time only. No I/O inside → exhaustively unit-tested.
- Same pattern for meetings: `meeting-decision.engine.ts` (§12.4) over a snapshot + presence-check answers + join/leave intervals.
- Session lifecycle `OPEN → REVIEW → FINAL` (admin-only `FINAL → REVIEW` unlock, audited). Close happens via a delayed BullMQ job **and** lazily on any read after `closes_at` (worker may be down).
- Every teacher change requires a note and writes `audit_logs` in the same DB transaction.

## Alternatives considered
| Option | Pros | Cons |
|---|---|---|
| GPS-only present/absent | Simple | Floor problem, fake GPS, proxy → unfair marks |
| QR code on projector | Cheap | Photo of QR can be forwarded; still needs GPS layer — rotating numeric code is equivalent and works without camera |
| Fully automatic finalization | Zero teacher effort | Over-trusts noisy signals; violates HITL goal |

## Consequences
- Teachers spend time only on REVIEW rows (confidence-based attendance — the core "story").
- Raw lat/lng is retention-limited (default 30 days); long-term we keep distance, accuracy, decision, reasons.
- Web browsers cannot detect mock location → MOCK_LOCATION rule exists in the engine but is only fed by a future native app.
