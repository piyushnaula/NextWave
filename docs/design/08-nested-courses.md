# 08 — Nested courses in the org tree

Status: **approved and implemented** (2026-11-06). See ADR-0007. Rules live in
`packages/shared/src/org-tree.ts` (`placementError`, `allowedChildTypes`, `courseChainLabel`), used by
the API and the Org structure screen.

## 1. Why
The admin wants every unit except the university to be movable, and to group branches under a
programme: **GEHU → B.Tech → B.Tech ECE / B.Tech CSE → Year → Section**. Today the tree is strictly
University → Course → Year → Section, so a course has no legal place to move (one university) and
"B.Tech" cannot hold ECE and CSE.

Success: the admin can move B.Tech ECE and B.Tech CSE under B.Tech in Admin › Org structure, and
attendance, chat, announcements, meetings, reports and HOD scope keep working unchanged for every
student and teacher under them.

## 2. Key finding: no new level, no migration
Most of the system is already depth-agnostic:

| Already generic | How |
|---|---|
| `ancestors()` | walks `parentId` one step at a time (guard: 10 levels) |
| `descendantIds()` / `sectionsUnder()` | recursive SQL |
| HOD scope | "every section under my course" (descendants) |
| Announcement visibility | user's units + **all** ancestors |
| Paths | materialised (`gehu/b-tech/ece/2023/a`), re-rooted on move |

Positional lookups (`const [section, year, course] = ancestors(id)`) stay correct **as long as a
year's parent is always a course**: position 2 is then the *nearest* course (ECE), which is what
labels, chats and branch checks expect. So nesting is a **validation-rule change**, not a schema change.

## 3. Decisions to approve
| # | Question | Proposal |
|---|---|---|
| D1 | New unit type ("Programme")? | **No.** A course may sit under another course. `UnitType` enum and DB schema unchanged → no migration. |
| D2 | Can a course hold both sub-courses and years? | **No — one or the other.** B.Tech holds ECE + CSE; ECE holds 2023 + 2024. Keeps reports, labels and roster matching unambiguous. |
| D3 | How deep? | **At most 3 course levels** (e.g. B.Tech → ECE → VLSI). Keeps label chains short and well inside the 10-level ancestor guard. |
| D4 | Labels | Section labels keep the **nearest course** (`ECE · 2023 · B`, unchanged length). Course pickers (meetings, reports, teaching profile, HOD) show the **chain**: `B.Tech › ECE`. |
| D5 | HOD of a parent course | Manages **everything under it** (B.Tech HOD sees ECE + CSE). Already true via descendants. |
| D6 | Teacher "branches" | A branch **covers its sub-courses**: branch B.Tech lets a teacher be assigned in ECE and CSE sections. Today only the nearest course is checked. |
| D8 | What may a branch HOD do with the parent course? (added 2026-11-06) | **Address it, read it, never edit it.** The HOD of B.Tech CSE may announce to B.Tech, open whole-course meetings for B.Tech, and view/export the B.Tech course report. Warnings, the below-limit badge, registers and attendance edits stay on their own branch (`manageableSectionIds` unchanged). |
| D7 | Roster CSV `course` column | Must name a **year-holding course**. If a short name is ambiguous (e.g. ECE under B.Tech and M.Tech) the row is rejected with "use B.Tech/ECE"; the path form is accepted. HOD rows may name any course. |

## 4. Rules (server-enforced, `PATCH /admin/units/:id` and `POST /admin/units`)
| Unit | Allowed parent | Also refused when |
|---|---|---|
| Course | university, or a course | target holds years (D2) · target is the course itself or one of its descendants (cycle) · result deeper than 3 course levels (D3) |
| Year | a course | target course holds sub-courses (D2) |
| Section | a year | — |
| University | — (never moves) | — |

Plus the existing rules: same short name already at the target → 409 (unchanged); archived targets
not allowed; every move audited (`org.move`), descendant paths re-rooted in one transaction,
section-chat titles refreshed, announcement caches invalidated.

Creating: "+ Add course" is offered on the university **and** on a course without years;
"+ Add year" only on a course without sub-courses.

## 5. Changes by area
| Area | File(s) | Change |
|---|---|---|
| Tree rules | `api/.../admin/org-admin.service.ts` | `CHILD_TYPE` → allowed-children list; cycle, mixing (D2) and depth (D3) checks in `create` / `update` |
| Labels | `api/.../org/org-query.service.ts` | `unitLabel(COURSE)` → chain `B.Tech › ECE`; section/year labels unchanged |
| Branch check | `org-admin.service.ts` (`assignTeacher`), `teaching-admin.service.ts` | a teacher branch matches the nearest course **or any ancestor course** (D6); options tree nests sub-courses |
| Roster import | `api/.../admin/roster.service.ts` | match year-holding courses only; ambiguous short name → row error; accept `B.Tech/ECE` (D7) |
| Course pickers | `web/.../admin/adminApi.ts`, `MeetingsPages.tsx`, `ReportsPage.tsx`, teaching profile | show chain labels (D4) |
| Org page | `web/.../admin/AdminOrgPage.tsx`, `orgMove.ts` | Move targets for courses (university + eligible courses, minus self/descendants); "+ Add course" on courses; clear reason when a target is not allowed |
| Shared | `packages/shared` | no schema change; optional `ORG_MAX_COURSE_DEPTH = 3` constant |

Not changed: Prisma schema, attendance, chat, meetings access (`COURSE` = everything under it, already
descendant-based — verified in tests), announcement fan-out.

## 6. Risks
| Risk | Mitigation |
|---|---|
| A positional `[, year, course]` lookup missed somewhere | D2 guarantees year → course parent; integration test walks every existing ancestors() caller with a nested tree |
| Ambiguous course names in pickers / CSV | Chain labels (D4); CSV rejects ambiguity (D7) |
| Moving a course with live data | Same transaction + audit as today's year moves; tree counts and HOD scope re-derived, nothing copied |
| Deep trees slow down ancestor walks | Depth ≤ 3 course levels → ≤ 6 parent lookups; hundreds of units total |

## 7. Tests
- **Unit (web):** `orgMove` — course targets include university and empty/sub-course-holding courses; exclude self, descendants, year-holding courses, too-deep results.
- **Integration (API):** create sub-course; move ECE under B.Tech (paths re-rooted, audit row, chat titles); cycle → 422; course into year-holding course → 422; year into sub-course-holding course → 422; depth 4 → 422; HOD of B.Tech manages ECE sections; branch B.Tech allows assignment in ECE; roster CSV ambiguous course → row error, `B.Tech/ECE` accepted; section label unchanged after move.
- **Browser:** move ECE + CSE under B.Tech in Org structure; take attendance, review, reports as faculty/HOD afterwards.

## 8. Plan (vertical slices)
1. **Rules + API** — create/move rules, labels, branch check, roster matching; integration tests.
2. **Org structure UI** — course move targets, "+ Add course" on courses, reasons for blocked targets; unit tests.
3. **Pickers** — chain labels in meetings, reports, teaching profile, HOD assignment.
4. **Verify** — full test suites, rebuild Docker, walk the admin / HOD / faculty / student flows.
