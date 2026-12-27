import { OwnerAvailability } from '@/components/owner-record';
import { requireOwnerSession } from '@/lib/owner-session';
export default async function AvailabilityPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/availability`);
  return <OwnerAvailability businessId={businessId} />;
}
