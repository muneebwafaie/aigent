'use client';

import { useState } from 'react';
import { useClerk, UserButton } from '@clerk/nextjs';

export function SignOut({ returnTo }: { returnTo?: string }) {
  const { signOut } = useClerk();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  async function leave() {
    setPending(true); setFailed(false);
    try { await signOut({ redirectUrl: returnTo ? `/sign-in?returnTo=${encodeURIComponent(returnTo)}` : '/sign-in' }); }
    catch { setPending(false); setFailed(true); }
  }
  return <><button className="secondary" disabled={pending} onClick={leave}>{pending ? 'Signing out…' : returnTo ? 'Reconnect sign-in' : 'Sign out'}</button>{failed && <p role="alert">Sign-out could not finish. Check your connection and try again.</p>}</>;
}

export function SessionControls() {
  return <nav className="actions" aria-label="Owner account"><UserButton /><SignOut /></nav>;
}
