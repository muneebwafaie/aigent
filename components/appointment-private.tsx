'use client';

import { Component, useEffect, useState, type ReactNode } from 'react';
import { ConvexProvider, ConvexReactClient, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { VisitorAppointmentChanges } from './appointment-changes';
import { AppointmentDetails } from './appointment-details';

export function PrivateAppointment() {
  const [client] = useState(() => new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!));
  return <ConvexProvider client={client}><PrivateError><PrivateView /></PrivateError></ConvexProvider>;
}
function Unavailable() {
  return <><h1>Appointment link unavailable</h1><p>This private link is invalid or has been revoked. Contact the business for a replacement link.</p></>;
}
function PrivateView() {
  const [access, setAccess] = useState<{ businessId: string; appointmentId: string; token: string } | null>(null);
  useEffect(() => {
    const read = () => {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      setAccess({ businessId: fragment.get('businessId') ?? '', appointmentId: fragment.get('appointmentId') ?? '', token: fragment.get('token') ?? '' });
    };
    read(); window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  const booking = useQuery(api.appointments.privateView, access ?? 'skip');
  if (!access || booking === undefined) return <p role="status">Loading your appointment…</p>;
  if (!booking) return <Unavailable />;
  return <><h1>{booking.status === 'confirmed' ? 'Your confirmed appointment' : booking.status === 'cancelled' ? 'Appointment cancelled' : `Your ${booking.status} appointment`}</h1><AppointmentDetails appointment={booking} /><VisitorAppointmentChanges access={access} booking={booking} /><p>Keep this link private. Anyone with it can view and manage this appointment before the visitor cutoff.</p></>;
}
class PrivateError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <><h1>Unable to load appointment</h1><p>Check your connection and reload this private link.</p></> : this.props.children; }
}
