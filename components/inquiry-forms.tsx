'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Doc, Id } from '@/convex/_generated/dataModel';
import type { FormDefinition, FormField } from '@/convex/lib/inquiryFormSchema';
import { OwnerWorkspace } from './workspace';

function failure(error: unknown) {
  return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save. Check your connection and owner access, then try again.';
}

export function OwnerForms({ businessId, formId, submissionId }: { businessId: string; formId?: string; submissionId?: string }) {
  const destination = `/dashboard/${businessId}/forms${formId ? `/${formId}` : ''}${submissionId ? `/submissions/${submissionId}` : ''}`;
  return <OwnerWorkspace businessId={businessId} destination={destination}><Forms businessId={businessId as Id<'businesses'>} formId={formId} submissionId={submissionId} /></OwnerWorkspace>;
}

function Forms({ businessId, formId, submissionId }: { businessId: Id<'businesses'>; formId?: string; submissionId?: string }) {
  const business = useQuery(api.workspaces.get, { businessId });
  if (!business) return <p role="status">Loading your business…</p>;
  return <>
    <Link href={`/dashboard/${businessId}`}>{business.name} workspace</Link>
    {formId && <div className="actions"><Link href={`/dashboard/${businessId}/forms`}>All inquiry forms</Link></div>}
    {formId === 'new' ? <><h1>Add inquiry form</h1><div className="desktop-only"><FormEditor businessId={businessId} /></div><p className="phone-only notice">Use a desktop to create or edit inquiry forms.</p></> : formId ? submissionId ? <Submission businessId={businessId} formId={formId as Id<'inquiryForms'>} submissionId={submissionId as Id<'inquirySubmissions'>} /> : <FormDetail businessId={businessId} formId={formId as Id<'inquiryForms'>} /> : <FormList businessId={businessId} />}
  </>;
}

function FormList({ businessId }: { businessId: Id<'businesses'> }) {
  const forms = useQuery(api.forms.list, { businessId });
  return <><h1>Inquiry forms</h1><p>Collect information from visitors and privately review their responses. Saving changes prepares a draft; publish your website to update the forms visitors see.</p><p className="phone-only notice">Review responses here. Use a desktop to create or edit inquiry forms.</p><Link className="button desktop-only" href={`/dashboard/${businessId}/forms/new`}>Add form</Link>
    {!forms ? <p role="status">Loading forms…</p> : !forms.length ? <p>No forms yet. Add a form to get started.</p> : <ul className="customer-list">{forms.map(form => <li className="card" key={form._id}><h2><Link href={`/dashboard/${businessId}/forms/${form._id}`}>{form.draft.title}</Link></h2><p>{form.publishedRevision === undefined ? 'Draft only' : form.publishedRevision === form.revision ? 'Saved version published' : 'Unpublished changes'}</p></li>)}</ul>}
  </>;
}

function FormDetail({ businessId, formId }: { businessId: Id<'businesses'>; formId: Id<'inquiryForms'> }) {
  const form = useQuery(api.forms.get, { businessId, formId });
  if (!form) return <p role="status">Loading form…</p>;
  return <><h1>{form.draft.title}</h1><p role="status">Form draft saved. Publish your website to make it public.</p><p>Forms appear only when inquiry forms are enabled in your published capability choices. Existing responses keep their original questions and choices.</p><p className="phone-only notice">Review responses here. Use a desktop to edit this inquiry form.</p><div className="desktop-only"><FormEditor key={form.revision} businessId={businessId} form={form} /></div><Submissions businessId={businessId} formId={formId} /></>;
}

function FormEditor({ businessId, form }: { businessId: Id<'businesses'>; form?: Doc<'inquiryForms'> }) {
  const [draft, setDraft] = useState<FormDefinition>(form?.draft ?? { title: '', description: '', fields: [] });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const save = useMutation(api.forms.save);
  const router = useRouter();
  function update(id: string, change: Partial<FormField>) {
    setDraft(current => ({ ...current, fields: current.fields.map(field => field.id === id ? { ...field, ...change } : field) }));
  }
  function add(type: FormField['type']) {
    setDraft(current => ({ ...current, fields: [...current.fields, { id: crypto.randomUUID(), type, label: '', required: false, choices: [] }] }));
  }
  async function persist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const formId = await save({ businessId, ...(form ? { formId: form._id, expectedRevision: form.revision } : {}), definition: draft });
      if (!form) router.push(`/dashboard/${businessId}/forms/${formId}`);
    } catch (error) { setError(failure(error)); }
    finally { setBusy(false); }
  }
  return <section className="card" aria-label="Form configuration"><h2>{form ? 'Edit saved draft' : 'Form configuration'}</h2><form onSubmit={persist} noValidate>
    <fieldset disabled={busy} className="inquiry-editor"><legend>Form details and fields</legend>
      <label htmlFor="form-title">Form title</label><input id="form-title" value={draft.title} maxLength={120} onChange={event => setDraft({ ...draft, title: event.target.value })} required />
      <label htmlFor="form-description">Form description (optional)</label><textarea id="form-description" value={draft.description} maxLength={2000} onChange={event => setDraft({ ...draft, description: event.target.value })} rows={3} />
      {draft.fields.map((field, index) => <fieldset className="card inquiry-field" key={field.id}><legend>Field {index + 1} · {field.type}</legend>
        <label htmlFor={`${field.id}-label`}>Field {index + 1} label</label><input id={`${field.id}-label`} value={field.label} maxLength={120} onChange={event => update(field.id, { label: event.target.value })} required />
        <label className="capability-choice"><input type="checkbox" checked={field.required} onChange={event => update(field.id, { required: event.target.checked })} />Field {index + 1} required</label>
        {field.type === 'choice' && <><label htmlFor={`${field.id}-choices`}>Field {index + 1} choices</label><textarea id={`${field.id}-choices`} rows={4} value={field.choices.join('\n')} onChange={event => update(field.id, { choices: event.target.value.split('\n') })} /><p>Enter 2–20 different choices, one per line.</p></>}
        {field.type === 'date' && <p>Dates collect information only. They do not book appointments or reserve capacity.</p>}
        <button type="button" className="secondary" onClick={() => setDraft({ ...draft, fields: draft.fields.filter(item => item.id !== field.id) })}>Remove field {index + 1}</button>
      </fieldset>)}
      <div className="actions">{(['text', 'choice', 'date'] as const).map(type => <button key={type} type="button" className="secondary" disabled={draft.fields.length >= 20} onClick={() => add(type)}>Add {type} field</button>)}</div>
      <p>Up to 20 fields. Mark any field required when visitors must answer it.</p>
      <button disabled={busy}>{busy ? 'Saving…' : 'Save form draft'}</button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form></section>;
}

function Submissions({ businessId, formId }: { businessId: Id<'businesses'>; formId: Id<'inquiryForms'> }) {
  const { results, status, loadMore } = usePaginatedQuery(api.forms.listSubmissions, { businessId, formId }, { initialNumItems: 20 });
  return <section aria-label="Private submissions"><h2>Private submissions</h2><p>Only this business's owner can review these responses.</p>
    {status === 'LoadingFirstPage' ? <p role="status">Loading submissions…</p> : !results.length ? <p>No submissions yet.</p> : <ul className="customer-list">{results.map(item => <li className="card" key={item.submissionId}><h3>{item.title}</h3><p>Received {new Date(item.receivedAt).toLocaleString()}</p><Link href={`/dashboard/${businessId}/forms/${formId}/submissions/${item.submissionId}`}>Review submission</Link></li>)}</ul>}
    {(status === 'CanLoadMore' || status === 'LoadingMore') && <button disabled={status !== 'CanLoadMore'} onClick={() => loadMore(20)}>Load more submissions</button>}
  </section>;
}

function Submission({ businessId, formId, submissionId }: { businessId: Id<'businesses'>; formId: Id<'inquiryForms'>; submissionId: Id<'inquirySubmissions'> }) {
  const item = useQuery(api.forms.getSubmission, { businessId, formId, submissionId });
  const review = useMutation(api.forms.markReviewed);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function markReviewed() {
    setBusy(true); setError('');
    try { await review({ businessId, formId, submissionId }); }
    catch (error) { setError(failure(error)); } finally { setBusy(false); }
  }
  if (!item) return <p role="status">Loading submission…</p>;
  return <><Link href={`/dashboard/${businessId}/forms/${formId}`}>Form and submissions</Link><h1>{item.definition.title} — submission</h1><p>Received {new Date(item._creationTime).toLocaleString()}. Questions are shown as they were when this inquiry was sent.</p><section className="card" aria-label="Submitted answers"><dl>{item.definition.fields.map(field => <div key={field.id}><dt>{field.label}</dt><dd className="customer-notes">{item.answers.find(answer => answer.fieldId === field.id)?.value || 'Not provided'}</dd></div>)}</dl></section><p>This inquiry does not create an order or reserve an appointment.</p>{item.reviewedAt !== undefined ? <p>Inquiry reviewed.</p> : <button disabled={busy} onClick={() => void markReviewed()}>Mark reviewed</button>}{error && <p role="alert">{error}</p>}</>;
}
