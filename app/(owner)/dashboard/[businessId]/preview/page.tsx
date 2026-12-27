import { OwnerWebsitePreview } from '@/components/owner-website-preview';
import { requireOwnerSession } from '@/lib/owner-session';
import { ownerOrigin } from '@/lib/owner-host';
export default async function PreviewPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/preview`);
  const origin = ownerOrigin();
  return <OwnerWebsitePreview businessId={businessId} storefrontOrigin={{ protocol: origin.protocol, port: origin.port }} />;
}
