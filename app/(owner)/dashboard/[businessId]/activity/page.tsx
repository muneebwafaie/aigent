import { OwnerBusinessActivity } from '@/components/business-activity';
import { requireOwnerSession } from '@/lib/owner-session';
export default async function ActivityPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/activity`);
  return <OwnerBusinessActivity businessId={businessId} />;
}
