'use client';

import { useState } from 'react';
import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { appointmentTime, type AppointmentView } from './appointment-details';

export function AppointmentAttendance({ businessId, booking }: { businessId: Id<'businesses'>; booking: AppointmentView & { attendanceRecordedAt?: number } }) {
  const mark = useMutation(api.appointmentAttendance.mark);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  async function record(outcome: 'completed' | 'no-show') {
    setBusy(true); setMessage('');
    try { await mark({ businessId, appointmentId: booking.appointmentId, expectedVersion: booking.changeVersion, outcome }); }
    catch (error) { setMessage(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to record attendance. Check your connection and reload the latest appointment.'); }
    finally { setBusy(false); }
  }
  if (booking.status !== 'confirmed') return booking.attendanceRecordedAt === undefined ? null : <p>Attendance recorded {appointmentTime(booking.attendanceRecordedAt, booking.timeZone)}. Any remaining after-buffer stays protected. Payment is recorded separately.</p>;
  return <section aria-label="Record appointment attendance"><p>After the booked service ends, mark completion or no-show. These outcomes are final and keep the saved after-buffer protected. Payment is recorded separately.</p>
    <div className="actions"><button disabled={busy} onClick={() => void record('completed')}>Mark completed</button><button disabled={busy} className="secondary" onClick={() => void record('no-show')}>Mark no-show</button></div><p role="status">{message}</p>
  </section>;
}
