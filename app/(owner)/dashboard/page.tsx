import { OwnerWorkspace } from '@/components/workspace';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function Dashboard() {
  await requireOwnerSession('/dashboard');
  return <OwnerWorkspace />;
}
