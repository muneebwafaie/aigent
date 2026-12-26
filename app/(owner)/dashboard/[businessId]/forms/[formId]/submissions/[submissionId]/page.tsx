import { OwnerForms } from '@/components/inquiry-forms';
import { requireOwnerSession } from '@/lib/owner-session';

export default async function SubmissionPage({ params }: { params: Promise<{ businessId: string; formId: string; submissionId: string }> }) {
  const { businessId, formId, submissionId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/forms/${formId}/submissions/${submissionId}`);
  return <OwnerForms businessId={businessId} formId={formId} submissionId={submissionId} />;
}
