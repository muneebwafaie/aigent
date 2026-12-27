import { OwnerOrderRecord } from '@/components/owner-record';
import { requireOwnerSession } from '@/lib/owner-session';
export default async function OrderPage({ params }: { params: Promise<{ businessId: string; orderId: string }> }) {
  const { businessId, orderId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/orders/${orderId}`);
  return <OwnerOrderRecord businessId={businessId} orderId={orderId} />;
}
