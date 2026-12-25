import { test, expect } from '@playwright/test';
import { signIn } from './support';

test('a failed identity-provider token request shows recovery and never exposes workspace details', async ({ page }) => {
  test.setTimeout(60000);
  const owner = await signIn(page, 'a');
  const destination = `/dashboard/${owner.businessId}`;
  // Fail the external transport only. No identity, token or persistence is substituted.
  const tokenRequests = '**/v1/client/sessions/**/tokens/convex**';
  await page.route(tokenRequests, route => route.abort('failed'));
  await page.goto(destination);
  await expect(page.getByRole('heading', { name: 'Sign in again to continue' })).toBeVisible({ timeout: 15000 });
  await expect(page.getByLabel('Business name')).toHaveCount(0);
  await page.unroute(tokenRequests);
  await page.getByRole('link', { name: 'Sign in again', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Reconnect your sign-in' })).toBeVisible();
  await page.getByRole('button', { name: 'Reconnect sign-in' }).click();
  await expect(page).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(destination)}`);
  await signIn(page, 'a');
  await page.goto(destination);
  await expect(page.getByRole('heading', { name: 'Asha Clothing', exact: true })).toBeVisible();
});
