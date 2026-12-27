import { AppointmentBooking } from './appointment-booking';
import type { Id } from '@/convex/_generated/dataModel';
import type { ReactNode } from 'react';
import type { Capabilities } from '@/convex/lib/capabilities';

export function CapabilityAvailability({ capabilities, business, forms }: { capabilities: Capabilities; business?: { businessId: Id<'businesses'>; hostname: string }; forms?: ReactNode }) {
  if (!capabilities.appointments && !capabilities.forms) return null;
  return <section aria-label="Online services"><h2>Online services</h2>
    {capabilities.appointments && (business ? <AppointmentBooking business={business} /> : <p>Appointments selected. Published services will be available on your website.</p>)}
    {capabilities.forms && (forms ?? <p>Configure inquiry forms in your workspace, then publish your website to make them available.</p>)}
  </section>;
}
