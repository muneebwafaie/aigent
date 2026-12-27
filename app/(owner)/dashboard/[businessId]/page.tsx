import { OwnerWorkspace } from '@/components/workspace';
import { requireOwnerSession } from '@/lib/owner-session';
import { ownerOrigin } from '@/lib/owner-host';

export default async function BusinessWorkspace({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}`);
  const origin = ownerOrigin();
  return <OwnerWorkspace businessId={businessId} storefrontOrigin={{ protocol: origin.protocol, port: origin.port }} />;
}
