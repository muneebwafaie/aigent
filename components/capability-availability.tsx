import type { ReactNode } from 'react';
import type { Capabilities } from '@/convex/lib/capabilities';

export function CapabilityAvailability({ capabilities, forms }: { capabilities: Capabilities; forms?: ReactNode }) {
  if (!capabilities.commerce && !capabilities.appointments && !capabilities.forms) return null;
  return <section aria-label="Online services"><h2>Online services</h2>
    {capabilities.commerce && <p>Online ordering is not available yet. Please contact the business directly.</p>}
    {capabilities.appointments && <p>Online booking is not available yet. Please contact the business directly.</p>}
    {capabilities.forms && (forms ?? <p>Configure inquiry forms in your workspace, then publish your website to make them available.</p>)}
  </section>;
}
