import { OwnerCustomers } from '@/components/customers';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function CustomerPage({ params }: { params: Promise<{ businessId: string; customerId: string }> }) {
  const { businessId, customerId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/customers/${customerId}`);
  return <OwnerCustomers businessId={businessId} customerId={customerId} />;
}
