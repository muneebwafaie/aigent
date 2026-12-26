import type { Capabilities } from '@/convex/lib/capabilities';

export function CapabilityAvailability({ capabilities }: { capabilities: Capabilities }) {
  if (!capabilities.commerce && !capabilities.appointments && !capabilities.forms) return null;
  return <section aria-label="Online services"><h2>Online services</h2>
    {capabilities.commerce && <p>Online ordering is not available yet. Please contact the business directly.</p>}
    {capabilities.appointments && <p>Online booking is not available yet. Please contact the business directly.</p>}
    {capabilities.forms && <p>Online inquiry forms are not available yet. Please contact the business directly.</p>}
  </section>;
}
