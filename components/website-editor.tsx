'use client';

import { useState } from 'react';
import type { Id } from '@/convex/_generated/dataModel';
import { ImageUpload } from './website-images';
import { WebsiteTemplatePicker } from './website-template-picker';
import { defaultDesign, type WebsiteContent, type WebsiteSection } from '@/convex/lib/siteContent';

export function WebsiteEditor({ draft, saving, onDirty, onSave, businessId, mediaBase, onBusy }: { draft: WebsiteContent; saving: boolean; onDirty: () => void; onSave: (content: WebsiteContent) => Promise<void>; businessId: Id<'businesses'>; mediaBase: string; onBusy: (busy: boolean) => void }) {
  const [content, setContent] = useState(draft);
  const [uploading, setUploading] = useState(false);
  function uploadBusy(busy: boolean) { setUploading(busy); onBusy(busy); }
  const [kind, setKind] = useState<WebsiteSection['kind']>('text');
  const design = content.design ?? defaultDesign();
  function change(update: Partial<WebsiteContent>) { setContent(current => ({ ...current, ...update })); onDirty(); }
  function appearance(update: Partial<typeof design>) { change({ design: { ...design, ...update } }); }
  function section(index: number, update: Partial<WebsiteSection>) {
    appearance({ sections: design.sections.map((item, at) => at === index ? { ...item, ...update } : item) });
  }
  function move(index: number, direction: number) {
    const sections = [...design.sections];
    [sections[index], sections[index + direction]] = [sections[index + direction], sections[index]];
    appearance({ sections });
  }
  return <form onSubmit={event => { event.preventDefault(); void onSave({ ...content, design }); }} onChange={onDirty}>
    <fieldset disabled={saving || uploading} className="editor-fields">
      <legend>Branding and content</legend>
      <WebsiteTemplatePicker design={design} onChange={templateId => appearance({ templateId })} />
      <label htmlFor="website-title">Website title</label>
      <input id="website-title" value={content.title} onChange={event => change({ title: event.target.value })} maxLength={120} required />
      <label htmlFor="website-description">Website description</label>
      <textarea id="website-description" value={content.description} onChange={event => change({ description: event.target.value })} maxLength={2000} rows={4} />
      <label htmlFor="website-contact">Contact details</label>
      <textarea id="website-contact" value={content.contact} onChange={event => change({ contact: event.target.value })} maxLength={500} rows={3} />
      <label htmlFor="brand-name">Brand name</label>
      <input id="brand-name" value={design.brandName} onChange={event => appearance({ brandName: event.target.value })} maxLength={120} />
      <ImageUpload businessId={businessId} mediaBase={mediaBase} label="Brand image" mediaId={design.logoId} onChange={logoId => appearance({ logoId })} onBusy={uploadBusy} />
      {design.logoId && <><label htmlFor="logo-alt">Brand image description</label><input id="logo-alt" value={design.logoAlt ?? ''} maxLength={160} onChange={event => appearance({ logoAlt: event.target.value })} /></>}
      <div className="grid appearance-fields">
        {(['accentColor', 'backgroundColor', 'textColor'] as const).map((field, index) => <label key={field}>{['Accent color', 'Background color', 'Text color'][index]}<input type="color" value={design[field]} onChange={event => appearance({ [field]: event.target.value })} /></label>)}
      </div>
      <label htmlFor="website-font">Website font</label>
      <select id="website-font" value={design.font} onChange={event => appearance({ font: event.target.value as typeof design.font })}><option value="sans">Modern sans serif</option><option value="serif">Classic serif</option><option value="rounded">Friendly rounded</option></select>
      <h3>Website sections</h3>
      <p>Add up to 12 sections. Use the arrows to arrange them in the order visitors should see.</p>
      {design.sections.map((item, index) => <fieldset className="section-editor" key={item.id} aria-label="Website section">
        <legend>{index + 1}. {item.kind === 'text' ? 'Text' : item.kind === 'image' ? 'Image and text' : 'Highlight'}</legend>
        <label htmlFor={`heading-${item.id}`}>Section heading</label>
        <input id={`heading-${item.id}`} value={item.heading} maxLength={120} onChange={event => section(index, { heading: event.target.value })} />
        <label htmlFor={`body-${item.id}`}>Section text</label>
        <textarea id={`body-${item.id}`} value={item.body} maxLength={2000} rows={3} onChange={event => section(index, { body: event.target.value })} />
        {item.kind === 'image' && <><ImageUpload businessId={businessId} mediaBase={mediaBase} label="Section image" mediaId={item.imageId} onChange={imageId => section(index, { imageId })} onBusy={uploadBusy} />
          {item.imageId && <><label htmlFor={`alt-${item.id}`}>Image description</label><input id={`alt-${item.id}`} value={item.imageAlt ?? ''} maxLength={160} onChange={event => section(index, { imageAlt: event.target.value })} /></>}
        </>}
        <label htmlFor={`align-${item.id}`}>Text alignment</label>
        <select id={`align-${item.id}`} value={item.align} onChange={event => section(index, { align: event.target.value as WebsiteSection['align'] })}><option value="left">Left</option><option value="center">Center</option></select>
        <div className="actions">
          <button className="secondary" type="button" disabled={index === 0} onClick={() => move(index, -1)} aria-label="Move section up">↑ Move up</button>
          <button className="secondary" type="button" disabled={index === design.sections.length - 1} onClick={() => move(index, 1)} aria-label="Move section down">↓ Move down</button>
          <button className="secondary" type="button" onClick={() => appearance({ sections: design.sections.filter((_, at) => at !== index) })}>Remove section</button>
        </div>
      </fieldset>)}
      <label htmlFor="section-kind">Section to add</label>
      <select id="section-kind" value={kind} onChange={event => setKind(event.target.value as WebsiteSection['kind'])}><option value="text">Text</option><option value="image">Image and text</option><option value="callout">Highlight</option></select>
      <div className="actions"><button type="button" className="secondary" disabled={design.sections.length >= 12} onClick={() => appearance({ sections: [...design.sections, { id: crypto.randomUUID(), kind, heading: '', body: '', align: 'left' }] })}>Add section</button></div>
      <button disabled={saving}>{saving ? 'Saving…' : 'Save draft'}</button>
    </fieldset>
  </form>;
}
