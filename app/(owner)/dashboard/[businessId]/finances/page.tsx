import { OwnerRecordedFinances } from '@/components/recorded-finances';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function FinancesPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/finances`);
  return <OwnerRecordedFinances businessId={businessId} />;
}
