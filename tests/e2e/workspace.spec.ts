import { test, expect } from '@playwright/test';

test('a signed-out owner can find sign-in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Your business, in one place' })).toBeVisible();
  await page.getByRole('link', { name: 'Owner sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Google/ })).toBeVisible();
  await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
});

test('a signed-out dashboard visit preserves a safe return destination', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fdashboard$/);
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
});
