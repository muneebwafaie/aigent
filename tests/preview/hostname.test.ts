/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, expect, test, vi } from 'vitest';
import schema from '../../convex/schema';
import { api, internal } from '../../convex/_generated/api';

const modules = import.meta.glob('../../convex/**/*.ts');
const aliasA = 'aigent-test6-a-6686c4.vercel.app';
const aliasB = 'aigent-test6-b-6686c4.vercel.app';
afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  vi.stubEnv('PLATFORM_HOSTNAME_SUFFIX', 'preview-storefront.invalid');
  vi.stubEnv('OWNER_HOSTNAME', 'owner-deployment.vercel.app');
  vi.stubEnv('CONVEX_CLOUD_URL', 'https://strong-orca-807.convex.cloud');
  vi.stubEnv('AIGENT_ASSIGNED_PREVIEW', '1');
  const t = convexTest(schema, modules);
  const identity = { issuer: 'https://example.clerk.accounts.dev', subject: 'synthetic-owner' };
  const a = await t.mutation(internal.operators.provision, { ...identity, name: 'TEST A', provisioningKey: 'a' });
  const b = await t.mutation(internal.operators.provision, { ...identity, name: 'TEST B', provisioningKey: 'b' });
  vi.stubEnv('AIGENT_PREVIEW_TEST_ALIASES', JSON.stringify([{ hostname: aliasA, businessId: a }, { hostname: aliasB, businessId: b }]));
  return { t, owner: t.withIdentity(identity), a, b };
}

test('an owner assigns only the exact test hostname bound to that business and public reads expose its published snapshot', async () => {
  const { t, owner, a, b } = await fixture();
  expect(await owner.mutation(api.sites.saveHostname, { businessId: a, hostname: aliasA.toUpperCase() })).toBe(aliasA);
  await owner.mutation(api.sites.saveHostname, { businessId: b, hostname: aliasB });
  await owner.mutation(api.sites.saveDraft, { businessId: a, title: 'TEST A', description: 'Published A', contact: '' });
  expect(await t.query(api.sites.resolveHostname, { hostname: aliasA })).toBeNull();
  await owner.mutation(api.sites.publish, { businessId: a });
  await owner.mutation(api.sites.saveDraft, { businessId: a, title: 'PRIVATE A', description: 'Private next draft', contact: '' });
  expect(await t.query(api.sites.resolveHostname, { hostname: aliasA })).toMatchObject({ businessId: a, title: 'TEST A', description: 'Published A' });
  expect(await t.query(api.sites.published, { businessId: b, hostname: aliasA })).toBeNull();
  expect(await t.query(api.sites.resolveHostname, { hostname: aliasB })).toBeNull();
});

test('disabling preview aliases withdraws existing public routing while the invalid fallback still works', async () => {
  const { t, owner, a } = await fixture();
  await owner.mutation(api.sites.saveHostname, { businessId: a, hostname: aliasA });
  await owner.mutation(api.sites.saveDraft, { businessId: a, title: 'TEST A', description: '', contact: '' });
  await owner.mutation(api.sites.publish, { businessId: a });
  vi.stubEnv('AIGENT_ASSIGNED_PREVIEW', undefined);
  expect(await t.query(api.sites.resolveHostname, { hostname: aliasA })).toBeNull();
  expect(await t.query(api.sites.published, { businessId: a, hostname: aliasA })).toBeNull();
  await expect(owner.mutation(api.sites.publish, { businessId: a })).rejects.toThrow(/hostname/);
  await owner.mutation(api.sites.saveHostname, { businessId: a, hostname: 'test-a.preview-storefront.invalid' });
  expect(await t.query(api.sites.resolveHostname, { hostname: 'test-a.preview-storefront.invalid' })).toMatchObject({ businessId: a, title: 'TEST A' });
});

test('owners see their own assigned test address without gaining permission to claim the other address', async () => {
  const { t, owner, a, b } = await fixture();
  expect(await owner.query(api.sites.getDraft, { businessId: a })).toMatchObject({ assignedPreviewHostname: aliasA, suffix: 'preview-storefront.invalid' });
  expect(await owner.query(api.sites.getDraft, { businessId: b })).toMatchObject({ assignedPreviewHostname: aliasB });
  for (const hostname of [aliasB, 'foreign.vercel.app', 'nested.aigent-test6-a-6686c4.vercel.app', 'owner-deployment.vercel.app']) {
    await expect(owner.mutation(api.sites.saveHostname, { businessId: a, hostname })).rejects.toThrow(/platform subdomain|reserved/);
  }
  await expect(t.query(api.sites.getDraft, { businessId: a })).rejects.toThrow(/Sign in again/);
  await expect(t.mutation(api.sites.saveHostname, { businessId: a, hostname: aliasA })).rejects.toThrow(/Sign in again/);
  const foreign = t.withIdentity({ issuer: 'https://example.clerk.accounts.dev', subject: 'other-owner' });
  await expect(foreign.mutation(api.sites.saveHostname, { businessId: a, hostname: aliasA })).rejects.toThrow(/unavailable/);
});

test('the provider shared namespace can never become a controlled platform suffix', async () => {
  const { owner, a } = await fixture();
  for (const suffix of ['vercel.app', 'project.vercel.app']) {
    vi.stubEnv('PLATFORM_HOSTNAME_SUFFIX', suffix);
    await expect(owner.mutation(api.sites.saveHostname, { businessId: a, hostname: `foreign.${suffix}` })).rejects.toThrow(/suffix/);
  }
});

test.each([
  ['CONVEX_CLOUD_URL', 'https://another-dev.convex.cloud'],
  ['AIGENT_ASSIGNED_PREVIEW', undefined],
  ['PLATFORM_HOSTNAME_SUFFIX', 'other.invalid'],
] as const)('fixed aliases fail closed outside the pinned preview environment: %s', async (key, value) => {
  const { t, owner, a } = await fixture();
  await owner.mutation(api.sites.saveHostname, { businessId: a, hostname: aliasA });
  await owner.mutation(api.sites.saveDraft, { businessId: a, title: 'TEST A', description: '', contact: '' });
  await owner.mutation(api.sites.publish, { businessId: a });
  vi.stubEnv(key, value);
  await expect(owner.mutation(api.sites.saveHostname, { businessId: a, hostname: aliasA })).rejects.toThrow(/platform subdomain/);
  expect(await t.query(api.sites.resolveHostname, { hostname: aliasA })).toBeNull();
  expect((await owner.query(api.sites.getDraft, { businessId: a })).assignedPreviewHostname).toBeNull();
});

test.each(['not json', '{}', '[]', '[null,null]'])('malformed alias configuration grants no hostname authority: %s', async config => {
  const { owner, a } = await fixture();
  vi.stubEnv('AIGENT_PREVIEW_TEST_ALIASES', config);
  await expect(owner.mutation(api.sites.saveHostname, { businessId: a, hostname: aliasA })).rejects.toThrow(/configuration is invalid/);
});
