# ADR-0006: Roll-call and CSV attendance replace GPS attendance

- Status: proposed (2026-10-22). Supersedes ADR-0003 (trust-aware GPS attendance engine).
- Context: the project owner decided to remove GPS-based attendance entirely (student phone flow,
  rotating projector code, location checks, device binding) and let teachers take attendance by
  roll call in the app or by importing a CSV, one class per file. Meeting attendance stays.

## Decision
Attendance for physical classes is a teacher action: the roster starts Present, the teacher marks
Absent / Excused, or imports a validated CSV. Both create the same session/record rows
(`mode ROLL_CALL | CSV_IMPORT`) and reuse the existing review → finalize → ERP export → appeals flow.
All GPS data, attempts, room presets and devices are deleted (owner's choice D1, backup first).

## Consequences
- Much simpler system: no open window, close jobs, decision engine, location retention, device limits.
- Proxy attendance is no longer prevented technically; accountability moves to the teacher (audited edits, appeals).
- Historical GPS-based percentages are gone; reports restart from meeting + roll-call data.
- Students never "mark" attendance; their app is read-only for attendance (My attendance, appeals).

## Alternatives considered
Keep GPS as optional (rejected: owner wants it removed, and two parallel physical-class modes double the UI and rules);
keep old records relabelled as roll call (rejected by owner: delete instead).
