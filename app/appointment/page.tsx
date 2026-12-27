import type { Metadata } from 'next';
import { PrivateAppointment } from '@/components/appointment-private';
export const metadata: Metadata = { title: 'Private appointment', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default function AppointmentPage() { return <main className="hero"><PrivateAppointment /></main>; }
