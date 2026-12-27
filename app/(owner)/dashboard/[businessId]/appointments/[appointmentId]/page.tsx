import { OwnerAppointmentRecord } from '@/components/owner-record';
import { requireOwnerSession } from '@/lib/owner-session';
export default async function AppointmentPage({ params }: { params: Promise<{ businessId: string; appointmentId: string }> }) {
  const { businessId, appointmentId } = await params;
  await requireOwnerSession(`/dashboard/${businessId}/appointments/${appointmentId}`);
  return <OwnerAppointmentRecord businessId={businessId} appointmentId={appointmentId} />;
}
