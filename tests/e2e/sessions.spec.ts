import { test, expect } from '@playwright/test';
import { signIn } from './support';

test('an owner can reconnect an unavailable session without losing the workspace destination', async ({ page }) => {
  const owner = await signIn(page, 'a');
  const destination = `/dashboard/${owner.businessId}`;
  await page.goto(`/sign-in?reauth=1&returnTo=${encodeURIComponent(destination)}`);
  await expect(page.getByRole('heading', { name: 'Reconnect your sign-in' })).toBeVisible();
  await page.getByRole('button', { name: 'Reconnect sign-in' }).click();
  await expect(page).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(destination)}`);
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
});
