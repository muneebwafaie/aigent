'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import { useStorefrontBusiness } from './storefront';

type PublishedForm = FunctionReturnType<typeof api.forms.published>[number];
const dateInformation = 'Dates collect information only. This inquiry does not place an order or book an appointment.';

export function StorefrontForms() {
  const context = useStorefrontBusiness();
  const forms = useQuery(api.forms.published, context);
  return <section aria-label="Inquiry forms"><h2>Send an inquiry</h2><p>{dateInformation}</p>
    {forms === undefined ? <p role="status">Loading inquiry forms…</p> : !forms.length ? <p>No inquiry forms are published yet. Please contact the business directly.</p> : forms.map(form => <VisitorForm key={`${form.formId}:${form.revision}`} form={form} />)}
  </section>;
}

function VisitorForm({ form }: { form: PublishedForm }) {
  const context = useStorefrontBusiness();
  const submit = useMutation(api.forms.submit);
  const [busy, setBusy] = useState(false), [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Map<string, string>>(() => new Map());
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setErrors(new Map());
    const element = event.currentTarget;
    const data = new FormData(element);
    try {
      await submit({ ...context, formId: form.formId, revision: form.revision, answers: form.fields.map(field => ({ fieldId: field.id, value: String(data.get(field.id) ?? '') })) });
      setSent(true);
    } catch (error) {
      if (error instanceof ConvexError && typeof error.data === 'string') setError(error.data);
      else if (error instanceof ConvexError && error.data && typeof error.data === 'object' && 'message' in error.data && 'fields' in error.data) {
        const details = error.data as { message: string; fields: { fieldId: string; message: string }[] };
        setError(details.message); setErrors(new Map(details.fields.map(field => [field.fieldId, field.message])));
        const first = element.elements.namedItem(details.fields[0]?.fieldId);
        if (first instanceof HTMLElement) first.focus();
      } else setError('Unable to send your inquiry. Check your connection and try again.');
    } finally { setBusy(false); }
  }
  if (sent) return <section className="card inquiry-confirmation" aria-label={`${form.title} confirmation`}><h3>{form.title}</h3><p role="status">Inquiry sent. Thank you — the business can now review your information.</p><button type="button" className="secondary" onClick={() => setSent(false)}>Send another inquiry</button></section>;
  return <form className="card inquiry-visitor" aria-label={form.title} onSubmit={send} noValidate><h3>{form.title}</h3><p>{form.description}</p>
    {form.fields.map(field => {
      const id = `${form.formId}-${field.id}`;
      const fieldError = errors.get(field.id);
      const attributes = { id, name: field.id, required: field.required, 'aria-invalid': !!fieldError, 'aria-describedby': fieldError ? `${id}-error` : undefined };
      return <div key={field.id}><label htmlFor={id}>{field.label}{field.required ? ' (required)' : ' (optional)'}</label>
        {field.type === 'choice' ? <select {...attributes} defaultValue=""><option value="">Choose an option</option>{field.choices.map(choice => <option key={choice} value={choice}>{choice}</option>)}</select> : field.type === 'date' ? <input {...attributes} type="date" /> : <textarea {...attributes} maxLength={2000} rows={3} />}
        {fieldError && <p id={`${id}-error`} className="inquiry-error">{fieldError}</p>}
      </div>;
    })}
    {error && <p role="alert">{error}</p>}
    <div className="actions"><button disabled={busy}>{busy ? 'Sending…' : 'Send inquiry'}</button></div>
  </form>;
}
