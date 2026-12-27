import { test, expect } from '@playwright/test';
import { identities, signIn, directClient, ownerAccess } from './support';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { makeFunctionReference } from 'convex/server';

test('a provisioned owner opens the requested workspace and saves business details', async ({ page }) => {
  const owner = (await identities()).a;
  await page.goto(`/dashboard/${owner.businessId}`);
  await expect(page).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${owner.businessId}`)}`);
  await signIn(page, 'a');
  await page.goto(`/dashboard/${owner.businessId}`);
  await expect(page.getByRole('heading', { name: 'Asha Clothing', exact: true })).toBeVisible();
  await page.getByLabel('Business name').fill('Asha Clothing Studio');
  await page.getByRole('button', { name: 'Save business name' }).click();
  await expect(page.getByRole('status')).toContainText('Business name saved.');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Asha Clothing Studio', exact: true })).toBeVisible();
  await page.getByLabel('Business name').fill('Asha Clothing');
  await page.getByRole('button', { name: 'Save business name' }).click();
  await expect(page.getByRole('heading', { name: 'Asha Clothing', exact: true })).toBeVisible();
});

test('two owners see only their own businesses and direct calls cannot cross that boundary', async ({ page, browser }) => {
  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  try {
    const [a, b] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b')]);
    await Promise.all([page.goto('/dashboard'), pageB.goto('/dashboard')]);
    await expect(page.getByRole('link', { name: 'Asha Clothing' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Bela Salon' })).toHaveCount(0);
    await expect(pageB.getByRole('link', { name: 'Bela Salon' })).toBeVisible();
    await expect(pageB.getByRole('link', { name: 'Asha Clothing' })).toHaveCount(0);
    const [clientA, clientB] = await Promise.all([directClient(page), directClient(pageB)]);
    for (const [client, other] of [[clientA, b], [clientB, a]] as const) {
      const businessId = other.businessId as Id<'businesses'>;
      await expect(client.query(api.workspaces.get, { businessId })).rejects.toThrow(/unavailable to your account/);
      await expect(client.mutation(api.workspaces.rename, { businessId, name: 'Stolen workspace' })).rejects.toThrow(/unavailable to your account/);
    }
    await page.goto(`/dashboard/${b.businessId}`);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
    await expect(page.getByLabel('Business name')).toHaveCount(0);
    await pageB.getByRole('link', { name: 'Bela Salon' }).click();
    await expect(pageB.getByRole('heading', { name: 'Bela Salon', exact: true })).toBeVisible();
    await expect(pageB.getByLabel('Business name')).toHaveValue('Bela Salon');
  } finally { await contextB.close(); }
});

test('an unrelated signed-in account cannot create or open a pilot workspace', async ({ page }) => {
  await signIn(page, 'outsider');
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'No workspace connected' })).toBeVisible();
  await expect(page.getByRole('button', { name: /create.*business|create.*workspace/i })).toHaveCount(0);
  const client = await directClient(page);
  await expect(client.query(api.workspaces.list, {})).resolves.toEqual([]);
  await expect(client.mutation(makeFunctionReference<'mutation'>('operators:provision'), { provisioningKey: 'outsider', name: 'Outsider', issuer: 'https://untrusted.invalid', subject: 'outsider' })).rejects.toThrow(/internal|Could not find public function/);
  const a = (await identities()).a;
  await expect(client.query(api.workspaces.get, { businessId: a.businessId as Id<'businesses'> })).rejects.toThrow(/unavailable to your account/);
  await page.goto(`/dashboard/${a.businessId}`);
  await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
  await expect(client.mutation(api.workspaces.rename, { businessId: a.businessId as Id<'businesses'>, name: 'Unauthorized' })).rejects.toThrow(/unavailable to your account/);
});

test('revoking owner membership removes an active workspace and denies later direct reads and writes', async ({ page }) => {
  const b = await signIn(page, 'b');
  await page.goto(`/dashboard/${b.businessId}`);
  await expect(page.getByRole('heading', { name: 'Bela Salon', exact: true })).toBeVisible();
  const client = await directClient(page);
  const otherBusinesses = (await client.query(api.workspaces.list, {})).filter(business => business._id !== b.businessId);
  try {
    await ownerAccess(b, false);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
    await expect(page.getByLabel('Business name')).toHaveCount(0);
    await expect(client.query(api.workspaces.get, { businessId: b.businessId as Id<'businesses'> })).rejects.toThrow(/unavailable to your account/);
    await expect(client.mutation(api.workspaces.rename, { businessId: b.businessId as Id<'businesses'>, name: 'Revoked write' })).rejects.toThrow(/unavailable to your account/);
    await page.getByRole('link', { name: 'Your workspaces', exact: true }).click();
    await expect(page).toHaveURL('/dashboard');
    await expect(client.query(api.workspaces.list, {})).resolves.toEqual(otherBusinesses);
    await expect(page.locator(`a[href="/dashboard/${b.businessId}"]`)).toHaveCount(0);
    if (!otherBusinesses.length) await expect(page.getByRole('heading', { name: 'No workspace connected' })).toBeVisible();
    else {
      await expect(page.getByRole('heading', { name: 'Your workspaces', exact: true })).toBeVisible();
      for (const business of otherBusinesses) await expect(page.locator(`a[href="/dashboard/${business._id}"]`)).toBeVisible();
    }
  } finally { await ownerAccess(b, true); }
});
