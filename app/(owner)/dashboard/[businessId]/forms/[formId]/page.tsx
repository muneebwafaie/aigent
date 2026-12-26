import { OwnerForms } from '@/components/inquiry-forms';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function FormPage({ params }: { params: Promise<{ businessId: string; formId: string }> }) {
  const { businessId, formId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/forms/${formId}`);
  return <OwnerForms businessId={businessId} formId={formId} />;
}
