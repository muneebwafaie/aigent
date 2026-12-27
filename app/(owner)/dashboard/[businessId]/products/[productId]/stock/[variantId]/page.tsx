import { OwnerStockRecord } from '@/components/owner-record';
import { requireOwnerSession } from '@/lib/owner-session';
export default async function StockPage({ params }: { params: Promise<{ businessId: string; productId: string; variantId: string }> }) {
  const { businessId, productId, variantId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/products/${productId}/stock/${variantId}`);
  return <OwnerStockRecord businessId={businessId} productId={productId} variantId={variantId} />;
}
