'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';

export function WebsitePanel({ businessId, storefrontOrigin }: { businessId: Id<'businesses'>; storefrontOrigin?: { protocol: string; port: string } }) {
  const website = useQuery(api.sites.getDraft, { businessId });
  const capabilities = useQuery(api.capabilities.get, { businessId });
  const saveDraft = useMutation(api.sites.saveDraft);
  const saveHostname = useMutation(api.sites.saveHostname);
  const publish = useMutation(api.sites.publish);
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [addressMessage, setAddressMessage] = useState('');
  const [addressSaving, setAddressSaving] = useState(false);
  if (!website || !capabilities) return <p>Loading website…</p>;
  const { draft } = website;

  function failure(error: unknown) {
    return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save. Check your connection and owner access, then try again.';
  }

  async function saveAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const hostname = String(new FormData(event.currentTarget).get('hostname'));
    const input = event.currentTarget.elements.namedItem('hostname') as HTMLInputElement;
    setAddressSaving(true); setAddressMessage('');
    try {
      input.value = await saveHostname({ businessId, hostname });
      setAddressMessage('Website address saved.');
    }
    catch (error) { setAddressMessage(failure(error)); }
    finally { setAddressSaving(false); }
  }

  async function publishWebsite() {
    setSaving(true); setMessage('');
    try { await publish({ businessId }); setMessage('Website published.'); }
    catch (error) { setMessage(failure(error)); }
    finally { setSaving(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true); setMessage('');
    try {
      await saveDraft({ businessId, title: String(form.get('title')), description: String(form.get('description')), contact: String(form.get('contact')) });
      setDirty(false);
      setMessage('Draft saved. Your live website has not changed.');
    } catch (error) {
      setMessage(failure(error));
    } finally { setSaving(false); }
  }

  return <section className="card" aria-label="Website">
    <h2>Website</h2>
    <p>Prepare your website, save your draft and preview it privately before publication.</p>
    <span className="status">{website.publishedAt ? 'Published' : 'Not published'}</span>
    <form onSubmit={saveAddress} key={website.hostname ?? 'no-address'}>
      <label htmlFor="website-hostname">Website hostname</label>
      <input id="website-hostname" name="hostname" defaultValue={website.hostname ?? ''} placeholder={`your-business.${website.suffix}`} required disabled={addressSaving} maxLength={253} autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby="website-address-help" />
      <p id="website-address-help">Choose an address ending in .{website.suffix}. Changing a live website's address takes effect immediately; its saved content stays the same.</p>
      <div className="actions"><button disabled={addressSaving}>{addressSaving ? 'Saving address…' : 'Save website address'}</button></div>
      <p aria-live="polite">{addressMessage}</p>
    </form>
    {website.hostname && website.publishedAt && <p><a href={`${storefrontOrigin?.protocol ?? 'https:'}//${website.hostname}${storefrontOrigin?.port ? `:${storefrontOrigin.port}` : ''}/`} target="_blank" rel="noreferrer">Open published website</a></p>}
    <form onSubmit={save} onChange={() => setDirty(true)} key={JSON.stringify(draft)}>
      <label htmlFor="website-title">Website title</label>
      <input id="website-title" name="title" defaultValue={draft.title} maxLength={120} required />
      <label htmlFor="website-description">Website description</label>
      <textarea id="website-description" name="description" defaultValue={draft.description} maxLength={2000} rows={5} />
      <label htmlFor="website-contact">Contact details</label>
      <textarea id="website-contact" name="contact" defaultValue={draft.contact} maxLength={500} rows={3} />
      <div className="actions"><button disabled={saving}>{saving ? 'Saving…' : 'Save draft'}</button><button type="button" className="secondary" onClick={() => setPreview(!preview)}>{preview ? 'Close preview' : 'Preview draft'}</button></div>
    </form>
    <p>Publication uses your saved draft. Save any changes before publishing.</p>
    {!capabilities.approved && <p><a href="#business-capabilities">Preview and approve your capability choices</a> before publishing.</p>}
    <button disabled={saving || addressSaving || dirty || !website.saved || !website.hostname || !capabilities.approved} onClick={publishWebsite}>{saving ? 'Working…' : 'Publish website'}</button>
    <p aria-live="polite">{message}</p>
    {preview && <section className="card site-content" aria-label="Draft preview"><div className="eyebrow">Private · saved draft preview</div><h2>{draft.title}</h2><p>{draft.description}</p><p>{draft.contact}</p></section>}
  </section>;
}
