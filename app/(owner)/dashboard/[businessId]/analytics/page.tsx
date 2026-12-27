import { OwnerAnalytics } from '@/components/website-analytics';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function AnalyticsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/analytics`);
  return <OwnerAnalytics businessId={businessId} />;
}
