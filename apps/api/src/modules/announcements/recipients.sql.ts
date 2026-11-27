import { Prisma } from '@prisma/client';

/**
 * Who receives a notice (snapshot at post time, and the "Will reach" estimate). Pure SQL builder
 * with no Nest dependencies, so the dev seed can use the exact same rule.
 */
export function recipientsSql(targetIds: string[], orgId: string, authorId: string) {
  // Section/year targets reach the students below them. A course or university target is an
  // institutional notice and also reaches staff members below it; the university reaches every
  // active account in the org. Pending/blocked accounts and the author are never recipients.
  return Prisma.sql`
    WITH RECURSIVE t AS (
      SELECT id, type FROM org_units WHERE id = ANY(${targetIds}::uuid[]) AND org_id = ${orgId}::uuid AND archived_at IS NULL
      UNION
      SELECT u.id, u.type FROM org_units u JOIN t ON u.parent_id = t.id WHERE u.archived_at IS NULL
    ),
    flags AS (
      SELECT COALESCE(bool_or(o.type IN ('COURSE', 'UNIVERSITY')), false) AS staff,
             COALESCE(bool_or(o.type = 'UNIVERSITY'), false) AS everyone
      FROM org_units o WHERE o.id = ANY(${targetIds}::uuid[]) AND o.org_id = ${orgId}::uuid
    ),
    x AS (
      SELECT um.user_id,
             CASE WHEN um.member_role = 'STUDENT' AND t.type = 'SECTION' THEN um.unit_id END AS section_id
      FROM unit_members um JOIN t ON t.id = um.unit_id CROSS JOIN flags
      WHERE um.member_role = 'STUDENT' OR flags.staff
      UNION ALL
      SELECT u.id, NULL::uuid FROM users u CROSS JOIN flags WHERE flags.everyone AND u.org_id = ${orgId}::uuid
    )
    SELECT x.user_id, (array_agg(x.section_id) FILTER (WHERE x.section_id IS NOT NULL))[1] AS section_id, bool_or(u.role = 'STUDENT') AS is_student
    FROM x JOIN users u ON u.id = x.user_id
    WHERE u.status = 'ACTIVE' AND u.id <> ${authorId}::uuid
    GROUP BY x.user_id`;
}
