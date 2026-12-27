'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import type { Capabilities } from '@/convex/lib/capabilities';
import { OrderOwnerPanel } from './order-owner';
import { AppointmentOwnerPanel } from './appointment-owner';
import { CapabilityAvailability } from './capability-availability';

const choices = [
  { key: 'commerce', label: 'Merchandise sales', help: 'Prepare products, maintain online stock and receive saved pickup requests before a shopper opens WhatsApp.' },
  { key: 'appointments', label: 'Appointments', help: 'Configure services and one shared concurrent-capacity pool. Publish services and review confirmed bookings below.' },
  { key: 'forms', label: 'Inquiry forms', help: 'Configure text, choice and date fields, publish them with your website, and privately review visitor inquiries.' },
] as const;

export function CapabilityPanel({ businessId }: { businessId: Id<'businesses'> }) {
  const orderSettings = useQuery(api.orders.getSettings, { businessId });
  const appointmentSettings = useQuery(api.appointments.getSettings, { businessId });
  const setup = useQuery(api.capabilities.get, { businessId });
  const save = useMutation(api.capabilities.save);
  const previewDraft = useMutation(api.capabilities.preview);
  const approveDraft = useMutation(api.capabilities.approve);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<FunctionReturnType<typeof api.capabilities.preview> | null>(null);
  if (!setup) return <p>Loading capability setup…</p>;
  const enabled = choices.filter(choice => setup.draft[choice.key]);
  const currentPreview = preview?.revision === setup.revision ? preview : null;

  function failure(error: unknown) {
    return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save. Check your connection and owner access, then try again.';
  }

  async function persist(capabilities: Capabilities, skip = false) {
    setBusy(true); setMessage('');
    try {
      await save({ businessId, capabilities, skip });
      setPreview(null);
      setMessage(skip ? '' : 'Capabilities saved as a draft. Your live website has not changed.');
    } catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void persist({ commerce: form.has('commerce'), appointments: form.has('appointments'), forms: form.has('forms') });
  }

  async function review() {
    setBusy(true); setMessage('');
    try { setPreview(await previewDraft({ businessId })); }
    catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }

  async function approve() {
    if (!currentPreview) return;
    setBusy(true); setMessage('');
    try {
      await approveDraft({ businessId, revision: currentPreview.revision });
      setMessage('Capability draft approved. Publish your website to make it public.');
    } catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }

  return <section className="card" id="business-capabilities" aria-label="Business capabilities">
    <div className="desktop-only"><h2>Choose what your business needs</h2>
    <p>Choose any combination, or start with a contact website. You can change these choices later. Contact details and all capability preparation are optional.</p>
    {setup.skipped && <p>Setup skipped. You can choose capabilities whenever you are ready.</p>}
    {setup.source === 'operator' && <p className="notice">{setup.approved ? 'Support-prepared capability choices approved by you.' : 'Prepared by pilot support. Preview and approve these choices before publication.'}</p>}
    {setup.note && <p className="customer-notes">{setup.note}</p>}
    <form key={setup.revision} onSubmit={submit}>
      <fieldset disabled={busy}><legend>Business capabilities</legend>
        {choices.map(choice => <label className="capability-choice" key={choice.key}><input type="checkbox" name={choice.key} defaultChecked={setup.draft[choice.key]} />{choice.label}</label>)}
      </fieldset>
      <div className="actions"><button disabled={busy}>Save capabilities</button><button type="button" className="secondary" disabled={busy} onClick={() => void persist({ commerce: false, appointments: false, forms: false }, true)}>Skip setup for now</button></div>
      <p>Skipping saves a contact-only draft and clears these choices. Your published website stays unchanged.</p>
    </form>
    <p aria-live="polite">{message}</p>
    <p>Draft capability setup. Saving choices does not activate online transactions or publish changes.</p>
    <p>Preview uses saved choices. Save any changes before reviewing. Your live website keeps its last published choices until you publish again.</p>
    <div className="actions"><button className="secondary" disabled={busy || !setup.revision} onClick={() => void review()}>Preview capability draft</button><button disabled={busy || !currentPreview || setup.approved} onClick={() => void approve()}>Approve capability draft</button></div>
    {!setup.approved && <p>Preview and approve the current capability draft before publishing your website.</p>}
    {currentPreview && <section className="card" aria-label="Private capability preview"><h3>Private capability preview</h3><p>Saved choices for your next publication:</p><ul>{choices.map(choice => <li key={choice.key}>{choice.label} · {currentPreview.capabilities[choice.key] ? 'selected' : 'not selected'}</li>)}</ul>{currentPreview.note && <p>{currentPreview.note}</p>}<CapabilityAvailability capabilities={currentPreview.capabilities} /></section>}
    <nav className="actions" aria-label="Capability setup">{enabled.map(choice => <a key={choice.key} href={`#setup-${choice.key}`}>{choice.label}</a>)}</nav>
    {!enabled.length && <p>No capabilities selected. Your contact website and customer directory are still available.</p>}
    </div>
    {!setup.draft.commerce && (setup.published.commerce || orderSettings?.hasRequests) && <OrderOwnerPanel businessId={businessId} recordsOnly />}
    {!setup.draft.appointments && (setup.published.appointments || appointmentSettings?.hasBookings) && <AppointmentOwnerPanel businessId={businessId} recordsOnly />}
    {enabled.map(choice => <section id={`setup-${choice.key}`} key={choice.key}><h3>{choice.label} setup</h3><p>{choice.help}</p>{choice.key === 'appointments' ? <AppointmentOwnerPanel businessId={businessId} /> : choice.key === 'commerce' ? <><p><Link href={`/dashboard/${businessId}/products`}>Manage products</Link></p><OrderOwnerPanel businessId={businessId} /></> : choice.key === 'forms' ? <p><a href={`/dashboard/${businessId}/forms`}>Configure forms and review submissions</a></p> : <p>No operational records are available for this capability yet.</p>}</section>)}
  </section>;
}
