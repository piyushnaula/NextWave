import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/ui';
import { UsersTab } from './UsersTab';

/** /admin/users — searchable list of everyone (the design's "Users" nav item). */
export function AdminUsersPage() {
  return (
    <>
      <PageHeader
        before="All "
        highlight="users"
        subtitle="Search by name, email or enrollment ID. Open a person to change their role or section."
        actions={
          <Link to="/admin?tab=pending" className="btn btn-g">
            Pending approvals
          </Link>
        }
      />
      <UsersTab />
    </>
  );
}
