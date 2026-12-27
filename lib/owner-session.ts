import 'server-only';
import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { workspaceReturn } from './owner-navigation';

export async function requireOwnerSession(destination: string) {
  if (!(await auth()).isAuthenticated) redirect(`/sign-in?returnTo=${encodeURIComponent(workspaceReturn(destination))}`);
}
