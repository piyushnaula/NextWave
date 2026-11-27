import { useMe } from '../../app/auth';
import { PageHeader } from '../../components/ui';

/**
 * Temporary landing page until the real dashboards land (M9: StudentHome, FacultyHome,
 * Reports, AdminConsole). Tracked in docs/PROGRESS.md.
 */
export function HomePlaceholder() {
  const me = useMe();
  return (
    <PageHeader
      before="Your campus, in one "
      highlight="wave."
      subtitle={`Hello, ${me.firstName}. This dashboard is being built — use the sidebar to open the sections that are ready.`}
    />
  );
}
