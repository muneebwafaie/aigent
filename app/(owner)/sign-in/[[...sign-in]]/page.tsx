import { SignIn } from '@clerk/nextjs';
import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { workspaceReturn } from '@/lib/owner-navigation';
import { SignOut } from '@/components/session-controls';

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const destination = workspaceReturn(params.returnTo);
  if ((await auth()).isAuthenticated) {
    if (params.reauth === '1') return <main><h1>Reconnect your sign-in</h1><p>End this session and sign in again with the account connected to your workspace. Your saved business details are safe.</p><SignOut returnTo={destination} /></main>;
    redirect(destination);
  }
  return <main><h1>Sign in to your workspace</h1><p>Use Google or a verification code sent to your email. Use the account your pilot operator connected to your business.</p><SignIn routing="hash" forceRedirectUrl={destination} signUpForceRedirectUrl={destination} signUpUrl={`/sign-up?returnTo=${encodeURIComponent(destination)}`} /><section><h2>Need help signing in?</h2><p>If Google sign-in is unavailable, use an email code for a verified email already connected to the same account. To recover your Google account, use <a href="https://accounts.google.com/signin/recovery">Google account recovery</a>. If you cannot access either method, contact your pilot operator. Creating another account does not transfer workspace access.</p><Link href="/">Return home</Link></section></main>;
}
