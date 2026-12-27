import { SignUp } from '@clerk/nextjs';
import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { workspaceReturn } from '@/lib/owner-navigation';

export default async function SignUpPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const destination = workspaceReturn((await searchParams).returnTo);
  if ((await auth()).isAuthenticated) redirect(destination);
  return <main><h1>Create your sign-in account</h1><p>An account lets your pilot operator connect an owner membership. It does not create a business.</p><SignUp routing="hash" forceRedirectUrl={destination} signInForceRedirectUrl={destination} signInUrl={`/sign-in?returnTo=${encodeURIComponent(destination)}`} /></main>;
}
