import { test, expect } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { identities } from './support';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

test('owner entry points reject storefront hosts and forged forwarding headers', async ({ request }) => {
  for (const path of ['/sign-in', '/sign-up', '/dashboard', '/dashboard/not-a-workspace']) {
    const response = await request.get(path, { headers: { host: 'shop.localhost:3000', 'x-forwarded-host': 'localhost:3000' }, maxRedirects: 0 });
    expect(response.status()).toBe(404);
    expect(await response.text()).not.toContain('clerk');
  }
  const owner = await request.get('/dashboard', { headers: { 'x-forwarded-host': 'shop.localhost:3000' }, maxRedirects: 0 });
  expect(owner.status()).toBe(307);
  expect(new URL(owner.headers().location, owner.url()).href).toBe('http://localhost:3000/sign-in?returnTo=%2Fdashboard');
});

test('direct anonymous callers cannot read private workspaces or provision a business', async () => {
  const url = process.env.CONVEX_E2E_URL;
  if (!url) throw new Error('Run npm run test:e2e to start isolated Convex');
  const client = new ConvexHttpClient(url);
  const businessId = (await identities()).a.businessId as Id<'businesses'>;
  await expect(client.query(makeFunctionReference<'query'>('workspaces:list'), {})).rejects.toThrow(/Sign in again/);
  await expect(client.query(api.workspaces.get, { businessId })).rejects.toThrow(/Sign in again/);
  await expect(client.mutation(api.workspaces.rename, { businessId, name: 'Anonymous write' })).rejects.toThrow(/Sign in again/);
  await expect(client.mutation(makeFunctionReference<'mutation'>('operators:provision'), {
    provisioningKey: 'untrusted', name: 'Untrusted', issuer: 'https://untrusted.invalid', subject: 'outsider',
  })).rejects.toThrow(/internal|Could not find public function/);
});
