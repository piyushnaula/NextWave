# ADR-0007: Courses may nest under courses (no new unit type)

- Status: accepted (2026-11-06). Design: `docs/design/08-nested-courses.md`.
- Context: the admin wants GEHU → B.Tech → B.Tech ECE / CSE → Year → Section and to move any unit except
  the university. The tree was strictly University → Course → Year → Section.

## Decision
Allow a course's parent to be the university **or another course** (max 3 course levels). A course holds
either sub-courses or years, never both. No new `UnitType`, no schema migration: the tree is already
stored as parent links plus materialised paths, and descendant/ancestor queries are recursive.

## Consequences
- The nearest course of a year stays at a fixed position in the ancestor chain, so existing section,
  chat and attendance code keeps working unchanged.
- HOD of a parent course manages all sections under it; a teacher branch covers its sub-courses.
- Course names can repeat in different places, so pickers show chains (`B.Tech › ECE`) and roster CSV
  rejects ambiguous course names.
- Validation moves from a one-line child-type map to explicit rules (cycle, mixing, depth), all server-side.

## Alternatives considered
- **New `PROGRAMME` level** (University → Programme → Course → Year → Section): clearer naming but needs a
  migration, every level-aware query and screen updated, and forces a programme on every course. Rejected:
  more work for the same result.
- **Fully free nesting (any unit under any unit):** breaks the `year → course` guarantee that labels,
  chats and branch checks depend on. Rejected.
- **Keep four levels** and archive the empty "B.Tech": no work, but does not give the grouping the admin asked for.
