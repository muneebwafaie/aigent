import { test, expect } from '@playwright/test';
import { setupClerkTestingToken } from '@clerk/testing/playwright';
import { createClerkClient } from '@clerk/backend';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import { identities, signIn } from './support';
import type { Id } from '../../convex/_generated/dataModel';

test('email verification codes return an owner to the requested workspace and ignore external redirect input', async ({ page }) => {
  test.setTimeout(60000);
  const owner = (await identities()).a;
  const destination = `/dashboard/${owner.businessId}`;
  await setupClerkTestingToken({ page });
  await page.goto(`/sign-in?returnTo=${encodeURIComponent(destination)}&redirect_url=https%3A%2F%2Fexample.org%2Foutside`);
  await page.getByLabel('Email address', { exact: true }).fill(owner.email);
  const codeSent = page.waitForResponse(response => response.url().includes('/prepare_first_factor') && response.request().method() === 'POST' && response.ok());
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await codeSent;
  await page.getByRole('textbox', { name: /code/i }).fill('424242');
  await expect(page).toHaveURL(destination, { timeout: 15000 });
  await expect(page.getByRole('heading', { name: 'Asha Clothing', exact: true })).toBeVisible({ timeout: 15000 });
});

test('return navigation accepts only workspace paths', async ({ page }) => {
  await signIn(page, 'a');
  for (const returnTo of ['https://example.org/outside', '//example.org', '/dashboard/../sign-in', '/dashboard?next=outside', '/dashboard-elsewhere', '/dashboard/placeholder/preview/extra', '/dashboard/placeholder/preview#outside', '/dashboard/placeholder/availability?businessId=other', '/dashboard/placeholder/finances/extra', '/dashboard/placeholder/finances?next=outside', '/dashboard\\outside', '/dashboard\n']) {
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(returnTo)}`);
    await expect(page).toHaveURL('/dashboard');
  }
  await page.goto('/sign-in?returnTo=%2Fdashboard&returnTo=%2Fdashboard%2Fother');
  await expect(page).toHaveURL('/dashboard');
});

test('sign-out hides business details and protects later dashboard visits', async ({ page }) => {
  const owner = await signIn(page, 'a');
  await page.goto(`/dashboard/${owner.businessId}`);
  await expect(page.getByLabel('Business name')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL('/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  await expect(page.getByLabel('Business name')).toHaveCount(0);
  await page.goto(`/dashboard/${owner.businessId}`);
  await expect(page).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${owner.businessId}`)}`);
});

test('Convex rejects a provider-issued token after its real expiry', async ({ page }) => {
  const owner = await signIn(page, 'a');
  const sessionId = await page.evaluate(() => window.Clerk.session?.id);
  if (!sessionId || !process.env.CONVEX_E2E_URL) throw new Error('Expected an isolated authenticated test session.');
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const { jwt } = await clerk.sessions.getToken(sessionId, 'convex', 3);
  const client = new ConvexHttpClient(process.env.CONVEX_E2E_URL);
  client.setAuth(jwt);
  await expect(client.query(api.workspaces.list, {})).resolves.toContainEqual(expect.objectContaining({ _id: owner.businessId, name: 'Asha Clothing' }));
  await expect(async () => {
    await expect(client.query(api.workspaces.list, {})).rejects.toThrow(/expired|Unauthenticated|Sign in again/i);
  }).toPass({ timeout: 15000, intervals: [1000] });
  await expect(client.mutation(api.workspaces.rename, { businessId: owner.businessId as Id<'businesses'>, name: 'Expired write' })).rejects.toThrow(/expired|Unauthenticated|Sign in again/i);
});

test('a provider-ended session removes the active workspace and offers sign-in recovery', async ({ page }) => {
  const owner = await signIn(page, 'a');
  await page.goto(`/dashboard/${owner.businessId}`);
  await expect(page.getByLabel('Business name')).toBeVisible();
  const sessionId = await page.evaluate(() => window.Clerk.session?.id);
  if (!sessionId) throw new Error('Expected a development test session.');
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  await clerk.sessions.revokeSession(sessionId);
  // Ask the real provider to synchronize the ended session; persistence and auth stay real.
  await page.evaluate(async () => { await window.Clerk.client?.reload(); });
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  await expect(page.getByLabel('Business name')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Google account recovery' })).toBeVisible();
  await page.goto(`/dashboard/${owner.businessId}`);
  await expect(page).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${owner.businessId}`)}`);
});
