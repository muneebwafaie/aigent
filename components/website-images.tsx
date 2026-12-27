'use client';

import { useEffect, useId, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import type { Id } from '@/convex/_generated/dataModel';

export function PrivateImage({ businessId, mediaId, mediaBase, alt, className }: { businessId: Id<'businesses'>; mediaId: Id<'media'>; mediaBase: string; alt: string; className?: string }) {
  const { getToken } = useAuth();
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    setSrc(''); setFailed(false);
    async function load() {
      try {
        const token = await getToken({ template: 'convex' });
        if (!token) throw new Error('Session unavailable');
        const result = await fetch(`${mediaBase}/media/private?businessId=${businessId}&mediaId=${mediaId}`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, cache: 'no-store' });
        if (!result.ok) throw new Error('Image unavailable');
        const blob = await result.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch { if (!controller.signal.aborted) setFailed(true); }
    }
    void load();
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [businessId, mediaId, mediaBase, getToken]);
  if (!src) return <p role="status">{failed ? 'Image unavailable. Check your connection and owner access.' : 'Loading image…'}</p>;
  return <img className={className} src={src} alt={alt} decoding="async" />;
}

// Shared authenticated upload boundary for individual placements and assortment batches.
export async function uploadBusinessImage(file: File, businessId: Id<'businesses'>, mediaBase: string, token: string | null): Promise<Id<'media'>> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > 2 * 1024 * 1024) throw new Error('Choose a PNG, JPEG or WebP image up to 2 MB.');
  if (!token) throw new Error('Sign in again to upload.');
  const result = await fetch(`${mediaBase}/media/upload?businessId=${businessId}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': file.type }, body: file });
  if (!result.ok) throw new Error(await result.text());
  return (await result.json()).mediaId;
}

export function ImageUpload({ businessId, mediaBase, label, mediaId, onChange, onBusy }: { businessId: Id<'businesses'>; mediaBase: string; label: 'Brand image' | 'Section image' | 'Product photo'; mediaId?: Id<'media'>; onChange: (id?: Id<'media'>) => void; onBusy: (busy: boolean) => void }) {
  const { getToken } = useAuth();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function upload(file?: File) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > 2 * 1024 * 1024) {
      setMessage('Choose a PNG, JPEG or WebP image up to 2 MB.'); return;
    }
    setBusy(true); onBusy(true); setMessage('');
    try {
      const token = await getToken({ template: 'convex' });
      const uploaded = await uploadBusinessImage(file, businessId, mediaBase, token);
      onChange(uploaded);
      setMessage('Image uploaded. Save draft to keep this placement.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to upload. Try again.'); }
    finally { setBusy(false); onBusy(false); }
  }
  return <div className="image-upload">
    <label htmlFor={id}>{label}</label>
    <input id={id} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={event => { void upload(event.target.files?.[0]); event.target.value = ''; }} />
    <p>PNG, JPEG or WebP, up to 2 MB. Images stay private until you publish them.</p>
    {busy && <p role="status">Uploading image…</p>}
    {mediaId && <><PrivateImage key={mediaId} businessId={businessId} mediaBase={mediaBase} mediaId={mediaId} alt={`${label} preview`} className="editor-image" /><button type="button" className="secondary" disabled={busy} onClick={() => { onChange(undefined); setMessage('Image removed from this draft. Save before publishing.'); }}>Remove {label.toLowerCase()}</button></>}
    <p aria-live="polite">{message}</p>
  </div>;
}
