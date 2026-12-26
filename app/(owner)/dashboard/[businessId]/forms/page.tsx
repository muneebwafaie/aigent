import { OwnerForms } from '@/components/inquiry-forms';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function FormsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/forms`);
  return <OwnerForms businessId={businessId} />;
}
