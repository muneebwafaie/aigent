import { ClerkProvider } from '@clerk/nextjs';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { isOwnerHost } from '@/lib/owner-host';

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  if (!isOwnerHost((await headers()).get('host'))) notFound();
  return <ClerkProvider signInUrl="/sign-in" signUpUrl="/sign-up" signInFallbackRedirectUrl="/dashboard" signUpFallbackRedirectUrl="/dashboard" afterSignOutUrl="/sign-in"><header><a href="/dashboard" className="wordmark">aigent<span> / owner workspace</span></a></header>{process.env.AIGENT_ASSIGNED_PREVIEW === '1' && <p role="note">New-version review preview. Use test data only. Website addresses ending in .invalid are reserved for review and cannot open a public storefront yet.</p>}{children}</ClerkProvider>;
}
