import { test, expect, type Page } from '@playwright/test';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, provisionCapabilityBusiness } from './support';

async function prepare(page: Page, role: 'a' | 'b', hostname: string) {
  const owner = await provisionCapabilityBusiness(await signIn(page, role));
  const client = await directClient(page);
  const businessId = owner.businessId as Id<'businesses'>;
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Inquiries welcome', description: 'Products and services from our shop.', contact: 'Call us for a confirmed appointment.' });
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: true, forms: true } });
  const preview = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
  return { ...owner, businessId, client, hostname };
}

async function createForm(page: Page, businessId: string, title: string) {
  await page.goto(`/dashboard/${businessId}`);
  const formsLink = page.getByRole('link', { name: 'Inquiry forms', exact: true }).first();
  await expect(formsLink).toBeVisible();
  await formsLink.click();
  await expect(page.getByRole('link', { name: 'Add form', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Add form', exact: true }).click();
  await page.getByLabel('Form title', { exact: true }).fill(title);
  await page.getByRole('button', { name: 'Add text field', exact: true }).click();
  await page.getByLabel('Field 1 label', { exact: true }).fill('Your message');
  await page.getByLabel('Field 1 required', { exact: true }).check();
  await page.getByRole('button', { name: 'Add choice field', exact: true }).click();
  await page.getByLabel('Field 2 label', { exact: true }).fill('Interested in');
  await page.getByLabel('Field 2 choices', { exact: true }).fill('Clothing\nSalon service');
  await page.getByLabel('Field 2 required', { exact: true }).check();
  await page.getByRole('button', { name: 'Add date field', exact: true }).click();
  await page.getByLabel('Field 3 label', { exact: true }).fill('Preferred date');
  await page.getByRole('button', { name: 'Save form draft', exact: true }).click();
  await expect(page.getByText('Form draft saved. Publish your website to make it public.', { exact: true })).toBeVisible();
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

async function publish(page: Page, businessId: string) {
  await page.goto(`/dashboard/${businessId}`);
  await page.getByRole('button', { name: 'Publish website', exact: true }).click();
  await expect(page.getByText('Website published.', { exact: true })).toBeVisible();
}

test('an owner configures a form, an anonymous phone visitor submits it and the owner reopens the persisted response', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const owner = await prepare(page, 'a', 'inquiries-journey.localhost');
  const formId = await createForm(page, owner.businessId, 'Ask our shop');
  await page.reload();
  await expect(page.getByLabel('Field 2 choices', { exact: true })).toHaveValue('Clothing\nSalon service');
  await publish(page, owner.businessId);
  const visitors = await browser.newContext({ viewport: { width: 375, height: 812 } });
  try {
    const visitor = await visitors.newPage();
    await visitor.goto(`http://${owner.hostname}:3000`);
    const form = visitor.getByRole('form', { name: 'Ask our shop', exact: true });
    await expect(form).toBeVisible();
    await form.getByRole('button', { name: 'Send inquiry', exact: true }).click();
    await expect(form.getByText('Your message is required.', { exact: true })).toBeVisible();
    await form.getByLabel('Your message', { exact: false }).fill('Please call Meera about a blue kurta.');
    await form.getByLabel('Interested in', { exact: false }).selectOption('Clothing');
    await form.getByLabel('Preferred date', { exact: false }).fill('2027-02-12');
    await form.getByRole('button', { name: 'Send inquiry', exact: true }).click();
    await expect(visitor.getByRole('status').filter({ hasText: 'Inquiry sent' })).toBeVisible();
    await expect(visitor.getByText('Dates collect information only. This inquiry does not place an order or book an appointment.', { exact: true })).toBeVisible();
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto(`/dashboard/${owner.businessId}/forms/${formId}`);
    await page.getByRole('link', { name: 'Review submission', exact: true }).click();
    await expect(page.getByText('Please call Meera about a blue kurta.', { exact: true })).toBeVisible();
    await expect(page.getByText('Clothing', { exact: true })).toBeVisible();
    await expect(page.getByText('2027-02-12', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Ask our shop — submission', exact: true })).toBeVisible();
    await expect(page.getByText('Please call Meera about a blue kurta.', { exact: true })).toBeVisible();
  } finally { await visitors.close(); }
});
