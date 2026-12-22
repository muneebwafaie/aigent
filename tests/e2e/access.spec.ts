import { test, expect } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';

test('direct anonymous callers cannot read private workspaces or provision a business', async () => {
  const url = process.env.CONVEX_E2E_URL;
  if (!url) throw new Error('Run npm run test:e2e to start isolated Convex');
  const client = new ConvexHttpClient(url);
  await expect(client.query(makeFunctionReference<'query'>('workspaces:list'), {})).rejects.toThrow(/Sign in again/);
  await expect(client.mutation(makeFunctionReference<'mutation'>('operators:provision'), {
    provisioningKey: 'untrusted', name: 'Untrusted', issuer: 'https://untrusted.invalid', subject: 'outsider',
  })).rejects.toThrow(/internal|Could not find public function/);
});
