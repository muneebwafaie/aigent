import { OwnerProducts } from '@/components/products';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function ProductsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/products`);
  return <OwnerProducts businessId={businessId} />;
}
