import { OwnerCustomerImport } from '@/components/customer-import';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function ImportPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams: Promise<{ preview?: string }> }) {
  const { businessId } = await params;
  const { preview } = await searchParams;
  await requireOwnerSession(`/dashboard/${businessId}/customers/import`);
  return <OwnerCustomerImport businessId={businessId} importId={preview} />;
}
