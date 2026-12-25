import { OwnerWorkspace } from '@/components/workspace';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function BusinessWorkspace({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}`);
  return <OwnerWorkspace businessId={businessId} />;
}
