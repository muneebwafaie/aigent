import { test, expect, type Page } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { clerk } from '@clerk/testing/playwright';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, identities, ownerAccess } from './support';

async function addCustomer(page: Page, businessId: string, name: string, phone = '') {
  await page.goto(`/dashboard/${businessId}/customers/new`);
  await page.getByLabel('Customer name').fill(name);
  await page.getByLabel('Phone (optional)').fill(phone);
  await page.getByRole('button', { name: 'Save customer', exact: true }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

test('an owner manually creates a customer and reopens persisted details without a visitor account', async ({ page }) => {
  const owner = await signIn(page, 'a');
  await page.goto(`/dashboard/${owner.businessId}`);
  await page.getByRole('link', { name: 'Customers', exact: true }).click();
  await page.getByRole('link', { name: 'Add customer', exact: true }).click();
  await page.getByLabel('Customer name').fill('Meera Shah');
  await page.getByLabel('Phone (optional)').fill('+91 98765 43210');
  await page.getByLabel('Email (optional)').fill('meera@example.com');
  await page.getByLabel('Notes (optional)').fill('Prefers an afternoon call.');
  await page.getByRole('button', { name: 'Save customer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Meera Shah', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('+91 98765 43210', { exact: true })).toBeVisible();
  await expect(page.getByText('meera@example.com', { exact: true })).toBeVisible();
  await expect(page.getByText('Prefers an afternoon call.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All customers', exact: true }).click();
  await page.getByRole('link', { name: 'Meera Shah', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Meera Shah', exact: true })).toBeVisible();
});

test('people sharing a phone remain separate through creation, search and an edit', async ({ page }) => {
  const owner = await signIn(page, 'a');
  const first = await addCustomer(page, owner.businessId, 'Nisha Patel', '9000012345');
  const second = await addCustomer(page, owner.businessId, 'Ravi Patel', '9000012345');
  expect(second).not.toBe(first);
  await page.getByRole('button', { name: 'Edit customer', exact: true }).click();
  await page.getByLabel('Notes (optional)').fill('Ravi collects his own purchases.');
  await page.getByRole('button', { name: 'Save customer', exact: true }).click();
  await expect(page.getByText('Ravi collects his own purchases.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All customers', exact: true }).click();
  await page.getByLabel('Find customers').fill('9000012345');
  await expect(page.getByRole('link', { name: 'Nisha Patel', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ravi Patel', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Nisha Patel', exact: true }).click();
  await expect(page.getByText('No notes', { exact: true })).toBeVisible();
  await expect(page.getByText('9000012345', { exact: true })).toBeVisible();
  // Existing relationships can also be recorded without any contact details.
  await addCustomer(page, owner.businessId, 'Uma Without Contact');
  await expect(page.getByText('Not recorded', { exact: true })).toHaveCount(2);
});

test('concurrent owners cannot read, create or edit customers across business IDs or mismatched references', async ({ page, browser }) => {
  test.setTimeout(60000);
  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  try {
    const [a, b] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b')]);
    const [idA, idB] = await Promise.all([
      addCustomer(page, a.businessId, 'Asha Private Person', '9888800001'),
      addCustomer(pageB, b.businessId, 'Bela Private Person', '9888800002'),
    ]);
    const [clientA, clientB] = await Promise.all([directClient(page), directClient(pageB)]);
    await Promise.all([
      { client: clientA, own: a, other: b, ownId: idA, otherId: idB, ownName: 'Asha Private Person', otherName: 'Bela Private Person', ownPage: page },
      { client: clientB, own: b, other: a, ownId: idB, otherId: idA, ownName: 'Bela Private Person', otherName: 'Asha Private Person', ownPage: pageB },
    ].map(async ({ client, own, other, ownId, otherId, ownName, otherName, ownPage }) => {
      const businessId = other.businessId as Id<'businesses'>;
      const customerId = otherId as Id<'customers'>;
      const fields = { name: 'Unauthorized change', phone: '', email: '', notes: '' };
      await expect(client.query(api.customers.list, { businessId, search: '', paginationOpts: { cursor: null, numItems: 20 } })).rejects.toThrow(/unavailable to your account/);
      await expect(client.query(api.customers.get, { businessId, customerId })).rejects.toThrow(/unavailable to your account/);
      await expect(client.mutation(api.customers.create, { businessId, ...fields })).rejects.toThrow(/unavailable to your account/);
      await expect(client.mutation(api.customers.update, { businessId, customerId, ...fields })).rejects.toThrow(/unavailable to your account/);
      const ownBusiness = own.businessId as Id<'businesses'>;
      await expect(client.query(api.customers.get, { businessId: ownBusiness, customerId })).rejects.toThrow(/Customer unavailable/);
      await expect(client.mutation(api.customers.update, { businessId: ownBusiness, customerId, ...fields })).rejects.toThrow(/Customer unavailable/);
      // Customer IDs cannot move a record into the caller's authorized context.
      for (const selectedBusiness of [other.businessId, own.businessId]) {
        await ownPage.goto(`/dashboard/${selectedBusiness}/customers/${otherId}`);
        await expect(ownPage.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
        await expect(ownPage.getByText(otherName, { exact: true })).toHaveCount(0);
        await expect(ownPage.getByRole('button', { name: 'Edit customer', exact: true })).toHaveCount(0);
      }
      await ownPage.goto(`/dashboard/${other.businessId}/customers/new`);
      await expect(ownPage.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
      await expect(ownPage.getByLabel('Customer name')).toHaveCount(0);
      await ownPage.goto(`/dashboard/${own.businessId}/customers`);
      await ownPage.getByLabel('Find customers').fill(otherName.split(' ')[0]);
      await expect(ownPage.getByText('No matching customers.', { exact: true })).toBeVisible();
      await ownPage.getByLabel('Find customers').fill('');
      await ownPage.getByRole('link', { name: ownName, exact: true }).click();
      await expect(ownPage).toHaveURL(`/dashboard/${own.businessId}/customers/${ownId}`);
      await expect(ownPage.getByRole('heading', { name: ownName, exact: true })).toBeVisible();
    }));
  } finally { await contextB.close(); }
});

test('customer search reaches older records beyond the first page and the list can load them', async ({ page }) => {
  const owner = await signIn(page, 'a');
  await addCustomer(page, owner.businessId, 'Archived Relationship');
  const client = await directClient(page);
  await Promise.all(Array.from({ length: 21 }, (_, index) => client.mutation(api.customers.create, {
    businessId: owner.businessId as Id<'businesses'>, name: `Recent Relationship ${index + 1}`, phone: '', email: '', notes: '',
  })));
  await page.getByRole('link', { name: 'All customers', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Load more customers', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Archived Relationship', exact: true })).toHaveCount(0);
  await page.getByLabel('Find customers').fill('Archived');
  await expect(page.getByRole('link', { name: 'Archived Relationship', exact: true })).toBeVisible();
  await page.getByLabel('Find customers').fill('');
  await page.getByRole('button', { name: 'Load more customers', exact: true }).click();
  await page.getByRole('link', { name: 'Archived Relationship', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Archived Relationship', exact: true })).toBeVisible();
});

test('invalid customer edits preserve saved details and optional contact fields can be cleared', async ({ page }) => {
  const owner = await signIn(page, 'a');
  const customerId = await addCustomer(page, owner.businessId, 'Sana Valid', '9000043210') as Id<'customers'>;
  await page.getByRole('button', { name: 'Edit customer', exact: true }).click();
  await page.getByLabel('Customer name').fill('   ');
  await page.getByRole('button', { name: 'Save customer', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Enter a customer name' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const client = await directClient(page);
  const fields = { businessId: owner.businessId as Id<'businesses'>, customerId, name: 'Sana Valid', phone: '9000043210', email: '', notes: '' };
  for (const invalid of [
    { name: 'x'.repeat(121) }, { phone: 'not a phone' }, { email: 'invalid-email' }, { notes: 'x'.repeat(2001) },
  ]) {
    await expect(client.mutation(api.customers.update, { ...fields, ...invalid })).rejects.toThrow(/customer name|phone number|valid email|customer notes/);
  }
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sana Valid', exact: true })).toBeVisible();
  await expect(page.getByText('9000043210', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit customer', exact: true }).click();
  await page.getByLabel('Phone (optional)').fill('');
  await page.getByRole('button', { name: 'Save customer', exact: true }).click();
  await expect(page.getByText('Not recorded', { exact: true })).toHaveCount(2);
  await page.reload();
  await expect(page.getByText('Not recorded', { exact: true })).toHaveCount(2);
});

test('a protected customer URL survives owner sign-in and rejects unsafe return destinations', async ({ page }) => {
  test.setTimeout(60000);
  const owner = await signIn(page, 'a');
  const id = await addCustomer(page, owner.businessId, 'Return Destination Person');
  const destination = `/dashboard/${owner.businessId}/customers/${id}`;
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL('/sign-in');
  await page.goto(destination);
  await expect(page).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(destination)}`);
  await clerk.signIn({ page, emailAddress: owner.email });
  await expect(page).toHaveURL(destination);
  await expect(page.getByRole('heading', { name: 'Return Destination Person', exact: true })).toBeVisible();
  for (const invalid of [`${destination}/extra`, `${destination}?next=outside`, `/dashboard/${owner.businessId}/customers/../sign-in`, '//example.org/dashboard/customers']) {
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(invalid)}`);
    await expect(page).toHaveURL('/dashboard');
  }
});

test('anonymous and unrelated signed-in callers have no public customer reads or writes', async ({ page }) => {
  const a = (await identities()).a;
  await signIn(page, 'a');
  const id = await addCustomer(page, a.businessId, 'Private Contact');
  const url = process.env.CONVEX_E2E_URL;
  if (!url) throw new Error('Run the isolated end-to-end wrapper.');
  const anonymous = new ConvexHttpClient(url);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL('/sign-in');
  await signIn(page, 'outsider');
  const outsider = await directClient(page);
  const businessId = a.businessId as Id<'businesses'>;
  const customerId = id as Id<'customers'>;
  for (const client of [anonymous, outsider]) {
    await expect(client.query(api.customers.list, { businessId, search: 'Private', paginationOpts: { cursor: null, numItems: 20 } })).rejects.toThrow(/Sign in again|unavailable to your account/);
    await expect(client.query(api.customers.get, { businessId, customerId })).rejects.toThrow(/Sign in again|unavailable to your account/);
    const fields = { name: 'Public write', phone: '', email: '', notes: '' };
    await expect(client.mutation(api.customers.create, { businessId, ...fields })).rejects.toThrow(/Sign in again|unavailable to your account/);
    await expect(client.mutation(api.customers.update, { businessId, customerId, ...fields })).rejects.toThrow(/Sign in again|unavailable to your account/);
  }
  await page.goto(`/dashboard/${a.businessId}/customers/${id}`);
  await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
  await expect(page.getByText('Private Contact', { exact: true })).toHaveCount(0);
});

test('membership revocation removes an open customer and immediately rejects later operations', async ({ page }) => {
  const owner = await signIn(page, 'b');
  const customerId = await addCustomer(page, owner.businessId, 'Revoked Private Contact') as Id<'customers'>;
  const businessId = owner.businessId as Id<'businesses'>;
  const client = await directClient(page);
  try {
    await ownerAccess(owner, false);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
    await expect(page.getByText('Revoked Private Contact', { exact: true })).toHaveCount(0);
    await expect(client.query(api.customers.get, { businessId, customerId })).rejects.toThrow(/unavailable to your account/);
    await expect(client.query(api.customers.list, { businessId, search: '', paginationOpts: { cursor: null, numItems: 20 } })).rejects.toThrow(/unavailable to your account/);
    const fields = { name: 'Revoked write', phone: '', email: '', notes: '' };
    await expect(client.mutation(api.customers.create, { businessId, ...fields })).rejects.toThrow(/unavailable to your account/);
    await expect(client.mutation(api.customers.update, { businessId, customerId, ...fields })).rejects.toThrow(/unavailable to your account/);
  } finally { await ownerAccess(owner, true); }
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Revoked Private Contact', exact: true })).toBeVisible();
});

test('an owner edits customer details and finds the persisted record by name, phone and email', async ({ page }) => {
  const owner = await signIn(page, 'a');
  await addCustomer(page, owner.businessId, 'Kiran Das', '9876500011');
  await page.getByRole('button', { name: 'Edit customer', exact: true }).click();
  await page.getByLabel('Customer name').fill('Kiran Rao');
  await page.getByLabel('Phone (optional)').fill('+91 99887 76655');
  await page.getByLabel('Email (optional)').fill('kiran.rao@example.com');
  await page.getByLabel('Notes (optional)').fill('Call on Friday.');
  await page.getByRole('button', { name: 'Save customer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kiran Rao', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Call on Friday.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All customers', exact: true }).click();
  for (const query of ['KIRAN RA', '+91 (99887) 76655', 'kiran.rao@example.com']) {
    await page.getByLabel('Find customers').fill(query);
    await expect(page.getByRole('link', { name: 'Kiran Rao', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Kiran Das', exact: true })).toHaveCount(0);
  }
  await page.getByLabel('Find customers').fill('NoSuchCustomer');
  await expect(page.getByText('No matching customers.', { exact: true })).toBeVisible();
  await page.getByLabel('Find customers').fill('');
  await page.getByRole('link', { name: 'Kiran Rao', exact: true }).click();
  await expect(page.getByText('+91 99887 76655', { exact: true })).toBeVisible();
});
