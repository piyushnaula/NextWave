# 07 — Roll-call attendance (replaces GPS attendance) · M11

Status: **proposed, waiting for approval**. Supersedes ADR-0003 (trust-aware GPS engine) — see ADR-0006.

## 1. Why
GPS + rotating-code attendance is removed completely. Teachers take attendance by **roll call** in the
app or by **importing a CSV** (one class per file). Meeting attendance (online classes) stays exactly as it is.

## 2. Decisions (agreed 2026-10-22)
| # | Question | Decision |
|---|---|---|
| D1 | Existing GPS data | **Delete all of it**: every GPS session with its records, appeals and attempts; room presets; device records. Percentages are then built from meeting attendance + new roll calls / imports only. Backup taken first. |
| D2 | Device binding (2 phones per student, "Link this device", admin device reset, shared-phone flags) | **Removed** (it only existed to stop proxy GPS marking). |
| D3 | Roll-call screen | Whole roster starts **Present**; the teacher taps Absent / Excused. Save → review (editable) → Finalize & lock; or Save & finalize at once. |
| D4 | CSV import | **One class per file**: teacher picks section, subject, date/time, uploads `enrollment_id,status[,note]`; preview (unknown IDs, duplicates, bad status, roster students missing from the file) → confirm. |

## 3. Flow
```mermaid
flowchart LR
  T[Teacher: Take attendance] --> P{Roll call or CSV?}
  P -->|Roll call| R[Roster, all Present → tap A / E] --> S[POST /attendance/roll-calls]
  P -->|CSV| U[Upload file] --> V[POST /attendance/csv-import/preview] --> C[Confirm marks] --> S
  S --> RV[Session REVIEW: edit with note] --> F[Finalize & lock → FINAL]
  S -->|Save & finalize| F
  F --> ERP[ERP CSV export / reports / appeals]
```
One create path for both: the CSV preview only parses and matches; confirming sends the same marks to
`POST /attendance/roll-calls` with `source: CSV_IMPORT`. No open window, no timers, no student action.

## 4. Rules (server-enforced)
- Only the teacher assigned to (section, subject) can create — a course head only for a class they teach themselves; anyone else gets 404. The course head can still review and edit the course's sessions; the admin can view.
- `marks` must cover **every active roster student exactly once** (no strangers, no gaps, no duplicates) → else 422 listing them.
- Status ∈ PRESENT / ABSENT / EXCUSED; a note is required for EXCUSED (as in review edits).
- `classAt` = date + time of the class (default now; from the timetable slot when prefilled); not in the future, at most 14 days back (appeal window) — older classes go through the admin.
- A second roll call for the same section + subject on the same day is allowed (double periods) but the UI warns first.
- Records are `decidedBy: TEACHER`, reason code `ROLL_CALL` or `CSV_IMPORT`; every create, edit and finalize is audited.
- Absent students get one in-app/push notice ("Marked absent in DBMS · 22 Oct — appeal within 14 days").
- CSV: ≤ 2 MB, ≤ 1,000 rows, header required; status accepts `P/A/E` or `PRESENT/ABSENT/EXCUSED` (any case);
  a template pre-filled with the section roster (all `P`) is downloadable.
- CSV: roster students missing from the file are shown before saving; they default to **Absent** and the teacher can switch them all to Present.

## 5. Data model changes (migration `m11_roll_call`)
| Change | Detail |
|---|---|
| `AttendanceMode` | `GEO` → removed; new `ROLL_CALL`, `CSV_IMPORT`; `MEETING` stays |
| Delete data (D1) | `DELETE FROM attendance_sessions WHERE mode='GEO'` (cascades records, attempts, appeals); notifications of kind `attendance_open`; `admin_flags` of type `DEVICE_RESET`; feature flag row `gps_attendance` |
| Drop tables | `attendance_attempts`, `room_presets`, `devices` |
| Drop columns | sessions: `code_enabled, center_lat, center_lng, center_accuracy_m, radius_m, code_secret, code_interval_s, room_preset_id, room_label`; records: `distance_m, accuracy_m, device_id, lat, lng, location_purged_at, submitted_at, attempts_used`; `timetable_slots.room_preset_id`; `users.has_smartphone`; `auth_sessions.device_id` |
| Enums | drop `AttemptOutcome`; `SessionStatus` loses `OPEN` (nothing is ever open now); `FlagType` loses `DEVICE_RESET` |
| Indexes | drop "one open session per section" |
| Appeals | reasons become `MARKED_WRONG` ("I was in class but marked absent"), `LATE`, `MEDICAL`, `NETWORK` (meetings), `OTHER`; old GPS codes (`BATTERY`, `GPS`, `NO_PHONE`) on surviving (meeting) appeals mapped to `OTHER` |
| Check constraint (follow-up migration `m11_session_window`) | `attendance_sessions_window_order` relaxed from `closes_at > opens_at` to `>=`: a roll call records one instant (`opens_at = closes_at = classAt`) |

## 6. API
**New**: `GET /attendance/roll-calls/roster?sectionId&subjectId` (roster + same-day warning) ·
`POST /attendance/roll-calls` {sectionId, subjectId, classAt?, source: ROLL_CALL|CSV_IMPORT, marks[], finalize?} ·
`POST /attendance/csv-import/preview` (multipart: file + sectionId + subjectId) · `GET /attendance/csv-import/template.csv?sectionId&subjectId`.
**Kept** (shared with meetings): sessions list/view/edit/add/finalize/finalize-bulk/export/share/unlock, review queue.
**Removed**: `POST /attendance/sessions` (GPS start), `…/code`, `…/extend`, `…/close`, `/attendance/room-presets*`,
student `/attendance/open`, `…/student`, `…/submit`; `/me/devices*`, `/me/device-reset-request`, admin device routes,
`/admin/devices/shared`, `/admin/system/purge-locations`; login `deviceKey`.
**Removed internals**: decision engine, geo, rotating code, submit service, close job + lazy close, retention-locations job,
attendance-submit metric/KPI, `gps_attendance` flag, policy `gps`, `devices`, `retention.exactLocation` (appeal window stays).

## 7. Web
- Faculty **Take attendance** (`/faculty/attendance/new`): tabs **Roll call** | **Import CSV**; section / subject / date-time
  (prefilled from timetable or `?section&subject`); roster with P / A / E toggles, search, live counts, "Mark all present";
  **Save** (→ review page) and **Save & finalize**. CSV tab: template download, upload, preview table, choose what to do with
  students missing from the file (Absent / Present), Import.
- Review / Summary / Sessions pages stay (shared with meetings), GPS bits removed; mode labels **Roll call · CSV import · Meeting**.
- Deleted: student `/attend` flow + phone shell, projector code page, room presets, geolocation and device libraries,
  onboarding "Link this device" step (onboarding → 2 steps), device-limit page, Settings devices card + location privacy,
  admin Devices tab / device cards / shared-phone flags, GPS policy card, "Exact student locations", System "Attendance submit" KPI.
- Student home: no "attendance open" banner; today's classes show *marked present / absent / not taken yet*.

## 8. Tests & verification
Rewrite `attendance.int-spec` for roll call + CSV (rules above, scope, audit, notifications, finalize, export); keep
`meeting-attendance.int-spec` untouched and green (regression guard for the shared paths); update reports / appeals /
system / admin / auth specs; e2e GPS journey → roll-call journey + CSV-import journey; k6 burst → roll-call save burst.
Seed: GPS history rewritten as roll-call history. Browser-verified both flows. Docs 01–06, runbook, README, PROGRESS (M11).

## 9. Risks
| Risk | Mitigation |
|---|---|
| Deleting history is irreversible | Database backup ("Back up now") before migrating; migration only touches `mode='GEO'` rows |
| Shared review/finalize breaks meetings | Strip GPS fields from `view` / `counts` first; meeting-attendance tests must stay green at every step |
| Teacher error in roll call | Records editable (with note) until Finalize; appeals for students; every change audited |
| Proxy attendance no longer prevented technically | Accepted trade-off: the teacher marks; the system no longer trusts phones |
