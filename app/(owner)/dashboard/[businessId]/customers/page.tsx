import { OwnerCustomers } from '@/components/customers';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function CustomersPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/customers`);
  return <OwnerCustomers businessId={businessId} />;
}
