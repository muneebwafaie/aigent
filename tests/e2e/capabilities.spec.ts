import { test, expect } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { signIn, directClient, prepareCapabilityDraft, provisionCapabilityBusiness, ownerAccess } from './support';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

test('an owner can skip setup, then independently choose and persist every capability combination', async ({ page }) => {
  test.setTimeout(90_000);
  const owner = await signIn(page, 'a');
  await page.goto(`/dashboard/${owner.businessId}`);
  const setup = page.getByRole('region', { name: 'Business capabilities', exact: true });
  await setup.getByRole('button', { name: 'Skip setup for now' }).click();
  await expect(setup.getByText('Setup skipped. You can choose capabilities whenever you are ready.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(setup.getByText('Setup skipped. You can choose capabilities whenever you are ready.', { exact: true })).toBeVisible();
  const choices = ['Merchandise sales', 'Appointments', 'Inquiry forms'];
  for (const combination of [1, 2, 4, 3, 5, 6, 7, 0]) {
    for (let i = 0; i < choices.length; i++) await setup.getByRole('checkbox', { name: choices[i], exact: true }).setChecked(Boolean(combination & (1 << i)));
    await setup.getByRole('button', { name: 'Save capabilities', exact: true }).click();
    await expect(setup.getByText('Capabilities saved as a draft. Your live website has not changed.', { exact: true })).toBeVisible();
    await page.reload();
    for (let i = 0; i < choices.length; i++) {
      const enabled = Boolean(combination & (1 << i));
      await expect(setup.getByRole('checkbox', { name: choices[i], exact: true })).toBeChecked({ checked: enabled });
      await expect(page.getByRole('navigation', { name: 'Capability setup' }).getByRole('link', { name: choices[i], exact: true })).toHaveCount(enabled ? 1 : 0);
      await expect(page.getByRole('heading', { name: `${choices[i]} setup`, exact: true })).toHaveCount(enabled ? 1 : 0);
    }
  }
  await expect(page.getByText('No capabilities selected. Your contact website and customer directory are still available.', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Customers', exact: true })).toBeVisible();
  await expect(page.getByLabel('Website title')).toBeVisible();
  await setup.getByRole('button', { name: 'Skip setup for now' }).click();
  await expect(setup.getByText('Setup skipped. You can choose capabilities whenever you are ready.', { exact: true })).toBeVisible();
});

test('support-prepared capability changes require private owner preview and approval before publication', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>;
  await page.goto(`/dashboard/${businessId}`);
  await expect(page.getByRole('heading', { name: 'Capability review fixture', exact: true })).toBeVisible();
  const client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Asha contact website', description: 'Our Pune shop.', contact: 'Call the shop directly.' });
  await client.mutation(api.sites.saveHostname, { businessId, hostname: 'capability-review.localhost' });
  await client.mutation(api.sites.publish, { businessId });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const publicSite = () => anonymous.query(api.sites.published, { businessId, hostname: 'capability-review.localhost' });
  expect(await publicSite()).toMatchObject({ businessId, capabilities: { commerce: false, appointments: false, forms: false } });
  const visitor = await browser.newContext();
  try {
    const storefront = await visitor.newPage();
    await storefront.goto('http://capability-review.localhost:3000');
    const documentStarted = await storefront.evaluate(() => performance.timeOrigin);
    await prepareCapabilityDraft(businessId, { commerce: false, appointments: true, forms: true }, 'Private support preparation: please review the service choices.');
    const setup = page.getByRole('region', { name: 'Business capabilities', exact: true });
    await expect(setup.getByText('Prepared by pilot support. Preview and approve these choices before publication.', { exact: true })).toBeVisible();
    await expect(setup.getByText('Private support preparation: please review the service choices.', { exact: true })).toBeVisible();
    await expect(setup.getByRole('checkbox', { name: 'Appointments', exact: true })).toBeChecked();
    const current = await client.query(api.capabilities.get, { businessId });
    await expect(client.mutation(makeFunctionReference<'mutation'>('capabilities:approve'), { businessId, revision: current.revision })).rejects.toThrow(/Preview the current capability draft/);
    await expect(client.mutation(api.sites.publish, { businessId })).rejects.toThrow(/Preview and approve the current capability draft/);
    expect((await publicSite())?.capabilities).toEqual({ commerce: false, appointments: false, forms: false });
    await expect(storefront.getByRole('region', { name: 'Online services' })).toHaveCount(0);
    await setup.getByRole('button', { name: 'Preview capability draft' }).click();
    const preview = setup.getByRole('region', { name: 'Private capability preview' });
    await expect(preview.getByText('Appointments · selected', { exact: true })).toBeVisible();
    await expect(preview.getByText('Inquiry forms · selected', { exact: true })).toBeVisible();
    await setup.getByRole('button', { name: 'Approve capability draft' }).click();
    await expect(setup.getByText('Capability draft approved. Publish your website to make it public.', { exact: true })).toBeVisible();
    expect((await publicSite())?.capabilities).toEqual({ commerce: false, appointments: false, forms: false });
    const website = page.getByRole('region', { name: 'Website', exact: true });
    await website.getByRole('button', { name: 'Publish website', exact: true }).click();
    await expect(website.getByText('Website published.', { exact: true })).toBeVisible();
    await expect(storefront.getByText('No services are available for online booking. Please contact the business directly.', { exact: true })).toBeVisible();
    await expect(storefront.getByText('No inquiry forms are published yet. Please contact the business directly.', { exact: true })).toBeVisible();
    expect(await publicSite()).toEqual({ businessId, hostname: 'capability-review.localhost', title: 'Asha contact website', description: 'Our Pune shop.', contact: 'Call the shop directly.', capabilities: { commerce: false, appointments: true, forms: true }, mediaBase: expect.any(String) });
    expect(await storefront.evaluate(() => performance.timeOrigin)).toBe(documentStarted);

    await prepareCapabilityDraft(businessId, { commerce: true, appointments: false, forms: false }, 'A second private proposal.');
    await setup.getByRole('button', { name: 'Preview capability draft' }).click();
    const stale = await client.query(api.capabilities.get, { businessId });
    await prepareCapabilityDraft(businessId, { commerce: true, appointments: false, forms: true }, 'A revised private proposal.');
    await expect(client.mutation(makeFunctionReference<'mutation'>('capabilities:approve'), { businessId, revision: stale.revision })).rejects.toThrow(/Preview the current capability draft/);
    await expect(client.mutation(api.sites.publish, { businessId })).rejects.toThrow(/Preview and approve the current capability draft/);
    expect((await publicSite())?.capabilities).toEqual({ commerce: false, appointments: true, forms: true });
    await expect(storefront.getByRole('region', { name: 'Products', exact: true })).toHaveCount(0);
    await page.reload();
    await expect(setup.getByText('A revised private proposal.', { exact: true })).toBeVisible();
    await setup.getByRole('button', { name: 'Preview capability draft' }).click();
    await expect(preview.getByText('Merchandise sales · selected', { exact: true })).toBeVisible();
    await setup.getByRole('button', { name: 'Approve capability draft' }).click();
    await website.getByRole('button', { name: 'Publish website', exact: true }).click();
    await expect(storefront.getByRole('region', { name: 'Products', exact: true })).toBeVisible();
    await expect(storefront.getByText('No services are available for online booking. Please contact the business directly.', { exact: true })).toHaveCount(0);
  } finally {
    await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
    await ownerAccess(owner, false);
    await visitor.close();
  }
});

test('capability drafts remain isolated across owners and no public caller can prepare an operator draft', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const contextB = await browser.newContext();
  const outsiderContext = await browser.newContext();
  const pageB = await contextB.newPage();
  const outsiderPage = await outsiderContext.newPage();
  const [a, b] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b')]);
  const aId = a.businessId as Id<'businesses'>;
  const bId = b.businessId as Id<'businesses'>;
  let revoked = false;
  try {
    await Promise.all([page.goto(`/dashboard/${aId}`), pageB.goto(`/dashboard/${bId}`)]);
    const setupA = page.getByRole('region', { name: 'Business capabilities', exact: true });
    const setupB = pageB.getByRole('region', { name: 'Business capabilities', exact: true });
    await Promise.all([setupA.getByRole('checkbox', { name: 'Merchandise sales', exact: true }).check(), setupB.getByRole('checkbox', { name: 'Appointments', exact: true }).check()]);
    await Promise.all([setupA.getByRole('button', { name: 'Save capabilities', exact: true }).click(), setupB.getByRole('button', { name: 'Save capabilities', exact: true }).click()]);
    await Promise.all([expect(setupA.getByText('Capabilities saved as a draft. Your live website has not changed.', { exact: true })).toBeVisible(), expect(setupB.getByText('Capabilities saved as a draft. Your live website has not changed.', { exact: true })).toBeVisible()]);
    await Promise.all([page.reload(), pageB.reload()]);
    await expect(setupA.getByRole('checkbox', { name: 'Merchandise sales', exact: true })).toBeChecked();
    await expect(setupA.getByRole('checkbox', { name: 'Appointments', exact: true })).not.toBeChecked();
    await expect(setupB.getByRole('checkbox', { name: 'Appointments', exact: true })).toBeChecked();
    await expect(setupB.getByRole('checkbox', { name: 'Merchandise sales', exact: true })).not.toBeChecked();
    await signIn(outsiderPage, 'outsider');
    await outsiderPage.goto('/dashboard');
    await expect(outsiderPage.getByRole('heading', { name: 'No workspace connected' })).toBeVisible();
    const [clientA, clientB, outsider] = await Promise.all([directClient(page), directClient(pageB), directClient(outsiderPage)]);
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const denied = async (client: ConvexHttpClient, businessId: Id<'businesses'>, message: RegExp) => {
      await expect(client.query(api.capabilities.get, { businessId })).rejects.toThrow(message);
      await expect(client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: false, forms: true } })).rejects.toThrow(message);
      await expect(client.mutation(api.capabilities.preview, { businessId })).rejects.toThrow(message);
      await expect(client.mutation(api.capabilities.approve, { businessId, revision: 1 })).rejects.toThrow(message);
    };
    await denied(clientA, bId, /unavailable to your account/);
    await denied(clientB, aId, /unavailable to your account/);
    for (const businessId of [aId, bId]) {
      await denied(anonymous, businessId, /Sign in again/);
      await denied(outsider, businessId, /unavailable to your account/);
    }
    for (const client of [anonymous, outsider, clientA, clientB]) {
      await expect(client.mutation(makeFunctionReference<'mutation'>('capabilities:prepareDraft'), { businessId: aId, capabilities: { commerce: true, appointments: true, forms: true }, note: 'Untrusted support edit' })).rejects.toThrow(/internal|Could not find public function/);
    }
    expect((await clientA.query(api.capabilities.get, { businessId: aId })).draft).toEqual({ commerce: true, appointments: false, forms: false });
    expect((await clientB.query(api.capabilities.get, { businessId: bId })).draft).toEqual({ commerce: false, appointments: true, forms: false });
    await page.goto(`/dashboard/${bId}`);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
    await page.goto(`/dashboard/${aId}`);
    await expect(setupA).toBeVisible();
    await ownerAccess(a, false); revoked = true;
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
    await expect(setupA).toHaveCount(0);
    await denied(clientA, aId, /unavailable to your account/);
    await expect(setupB.getByRole('checkbox', { name: 'Appointments', exact: true })).toBeChecked();
  } finally {
    if (revoked) await ownerAccess(a, true);
    for (const [ownerPage, businessId] of [[page, aId], [pageB, bId]] as const) {
      await ownerPage.goto(`/dashboard/${businessId}`);
      const setup = ownerPage.getByRole('region', { name: 'Business capabilities', exact: true });
      await setup.getByRole('button', { name: 'Skip setup for now' }).click();
      await expect(setup.getByText('Setup skipped. You can choose capabilities whenever you are ready.', { exact: true })).toBeVisible();
    }
    await contextB.close();
    await outsiderContext.close();
  }
});
