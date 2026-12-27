'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { defaultDesign, type WebsiteContent as Content } from '@/convex/lib/siteContent';
import { siteTemplate } from '@/convex/lib/siteTemplates';
import { TemplateAdjustments } from './website-template-picker';
import { WebsiteEditor } from './website-editor';
import { WebsiteContent } from './website-content';
import { PrivateImage } from './website-images';

export function WebsitePanel({ businessId, storefrontOrigin, previewOnly = false }: { previewOnly?: boolean; businessId: Id<'businesses'>; storefrontOrigin?: { protocol: string; port: string } }) {
  const website = useQuery(api.sites.getDraft, { businessId });
  const capabilities = useQuery(api.capabilities.get, { businessId });
  const saveDraft = useMutation(api.sites.saveDraft);
  const saveHostname = useMutation(api.sites.saveHostname);
  const publish = useMutation(api.sites.publish);
  const [uploading, setUploading] = useState(false);
  const [previewWidth, setPreviewWidth] = useState('desktop');
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [addressMessage, setAddressMessage] = useState('');
  const [addressSaving, setAddressSaving] = useState(false);
  if (!website || !capabilities) return <p>Loading website…</p>;
  const { draft } = website;
  const template = siteTemplate(draft.design?.templateId);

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

  async function save(content: Content) {
    setSaving(true); setMessage('');
    try {
      await saveDraft({ businessId, ...content });
      setDirty(false);
      setMessage('Draft saved. Your live website has not changed.');
    } catch (error) {
      setMessage(failure(error));
    } finally { setSaving(false); }
  }

  return <section className="card" aria-label="Website">
    <h2>{previewOnly ? "Saved website preview" : "Website"}</h2>
    <p>{previewOnly ? "Private preview of your saved draft. Use a desktop to edit and publish your website." : "Prepare your website, save your draft and preview it privately before publication."}</p>
    <span className="status">{website.publishedAt ? 'Published' : 'Not published'}</span>
    {!previewOnly && <div className="desktop-only"><form onSubmit={saveAddress} key={website.hostname ?? 'no-address'}>
      <label htmlFor="website-hostname">Website hostname</label>
      <input id="website-hostname" name="hostname" defaultValue={website.hostname ?? ''} placeholder={website.assignedPreviewHostname ?? `your-business.${website.suffix}`} required disabled={addressSaving} maxLength={253} autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby="website-address-help" />
      <p id="website-address-help">{website.assignedPreviewHostname ? `Your assigned test address is ${website.assignedPreviewHostname}.` : `Choose an address ending in .${website.suffix}.`} {website.suffix.endsWith('.invalid') && 'Addresses ending in .invalid are placeholders and cannot open on the public internet.'} Changing a live website's address takes effect immediately; its saved content stays the same.</p>
      <div className="actions"><button disabled={addressSaving}>{addressSaving ? 'Saving address…' : 'Save website address'}</button></div>
      <p aria-live="polite">{addressMessage}</p>
    </form>
    </div>}
    {website.hostname && website.publishedAt && <p><a href={`${storefrontOrigin?.protocol ?? 'https:'}//${website.hostname}${storefrontOrigin?.port ? `:${storefrontOrigin.port}` : ''}/`} target="_blank" rel="noreferrer">Open published website</a></p>}
    {!previewOnly && <div className="desktop-only"><WebsiteEditor businessId={businessId} mediaBase={website.mediaBase} onBusy={setUploading} key={JSON.stringify(draft)} draft={draft} saving={saving} onDirty={() => setDirty(true)} onSave={save} /></div>}
    {!previewOnly && <div className="actions"><button type="button" className="secondary" onClick={() => setPreview(!preview)}>{preview ? 'Close preview' : 'Preview draft'}</button></div>}
    {!previewOnly && <div className="desktop-only"><p>Publication uses your saved draft. Save any changes before publishing.</p>
    {!capabilities.approved && <p><a href="#business-capabilities">Preview and approve your capability choices</a> before publishing.</p>}
    {!website.templateEligible && <p className="notice">{template.name} is not included with Basic. Choose an included template and save your draft before publishing.</p>}
    <button disabled={saving || uploading || addressSaving || dirty || !website.saved || !website.hostname || !capabilities.approved || !website.templateEligible} onClick={publishWebsite}>{saving ? 'Working…' : 'Publish website'}</button>
    <p aria-live="polite">{message}</p>
    </div>}
    {(previewOnly || preview) && <section className="card site-content" aria-label="Draft preview">
      <div className="eyebrow">Private · saved draft preview</div>
      <p>Saved template: {template.name}</p>
      <TemplateAdjustments design={draft.design ?? defaultDesign()} />
      <label htmlFor="preview-width">Preview width</label>
      <select id="preview-width" value={previewWidth} onChange={event => setPreviewWidth(event.target.value)}><option value="desktop">Desktop</option><option value="phone">Phone</option></select>
      <div className={previewWidth === 'phone' ? 'phone-preview' : ''}>
        <WebsiteContent content={draft} image={(id, alt, className) => <PrivateImage key={id} businessId={businessId} mediaBase={website.mediaBase} mediaId={id} alt={alt} className={className} />} />
      </div>
    </section>}
  </section>;
}
