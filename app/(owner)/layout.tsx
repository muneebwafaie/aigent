import { ClerkProvider } from '@clerk/nextjs';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { isOwnerHost } from '@/lib/owner-host';

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  if (!isOwnerHost((await headers()).get('host'))) notFound();
  return <ClerkProvider signInUrl="/sign-in" signUpUrl="/sign-up" signInFallbackRedirectUrl="/dashboard" signUpFallbackRedirectUrl="/dashboard" afterSignOutUrl="/sign-in"><header><a href="/" className="wordmark">aigent<span> / owner workspace</span></a></header>{children}</ClerkProvider>;
}
