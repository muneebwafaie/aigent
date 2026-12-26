import { test, expect, type Page } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, ownerAccess } from './support';

async function upload(page: Page, csv: string) {
  await page.getByLabel('Customer CSV file').setInputFiles({ name: 'customers.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Preview import', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review customer import' })).toBeVisible();
}

test('an owner previews and explicitly reviews additions, then finds persisted imported customers', async ({ page }) => {
  const owner = await signIn(page, 'a');
  await page.goto(`/dashboard/${owner.businessId}/customers`);
  await page.getByRole('link', { name: 'Import customers', exact: true }).click();
  await upload(page, 'external_id,name,phone,email,notes\nlegacy-101,Leela Import,9000011199,leela@example.com,"Prefers Friday, afternoon"\nlegacy-102,Tara Import,,,');
  await expect(page.getByText('Addition', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Apply reviewed changes' })).toBeDisabled();
  // A preview survives reload and creates no directory records before explicit apply.
  const previewUrl = page.url();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Review customer import' })).toBeVisible();
  await page.goto(`/dashboard/${owner.businessId}/customers`);
  await page.getByLabel('Find customers').fill('Leela Import');
  await expect(page.getByText('No matching customers.', { exact: true })).toBeVisible();
  await page.goto(previewUrl);
  await page.getByLabel('Decision for row 2', { exact: true }).selectOption('add');
  await page.getByLabel('Decision for row 3', { exact: true }).selectOption('add');
  await page.getByRole('button', { name: 'Apply reviewed changes' }).click();
  await expect(page.getByText('Import applied: 2 added, 0 updated, 0 skipped.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Import applied: 2 added, 0 updated, 0 skipped.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All customers', exact: true }).click();
  await page.getByLabel('Find customers').fill('leela@example.com');
  await page.getByRole('link', { name: 'Leela Import', exact: true }).click();
  await expect(page.getByText('Prefers Friday, afternoon', { exact: true })).toBeVisible();
});

test('reviewed updates and repeat imports retain customer identity and preserve blank fields', async ({ page }) => {
  const owner = await signIn(page, 'a');
  const businessId = owner.businessId as Id<'businesses'>;
  const client = await directClient(page);
  const customerId = await client.mutation(api.customers.create, { businessId, name: 'Sonal Existing', phone: '9000017722', email: 'sonal@example.com', notes: 'Keep this note.' });
  await page.goto(`/dashboard/${businessId}/customers/import`);
  await upload(page, 'external_id,name,email,phone,notes\nregister:200,Sonal Existing,SONAL@example.com,,');
  await expect(page.getByText('Proposed match', { exact: true })).toBeVisible();
  await expect(page.getByText('Keep this note.', { exact: true })).toBeVisible();
  await page.getByLabel('Decision for row 2', { exact: true }).selectOption(`update:${customerId}`);
  await page.getByRole('button', { name: 'Apply reviewed changes' }).click();
  await expect(page.getByText('Import applied: 0 added, 1 updated, 0 skipped.', { exact: true })).toBeVisible();
  const appliedId = new URL(page.url()).searchParams.get('preview') as Id<'customerImports'>;
  // A lost-response retry cannot replay writes, even after a later manual edit.
  await client.mutation(api.customers.update, { businessId, customerId, name: 'Sonal Current', phone: '9000017722', email: 'sonal@example.com', notes: 'Keep this note.' });
  await client.mutation(api.customerImports.apply, { businessId, importId: appliedId, decisions: [{ row: 2, action: 'update', customerId }] });
  await page.goto(`/dashboard/${businessId}/customers/${customerId}`);
  await expect(page.getByRole('heading', { name: 'Sonal Current', exact: true })).toBeVisible();
  await page.goto(`/dashboard/${businessId}/customers/import`);
  // Changed contact details and row position still resolve through the accepted reference.
  await upload(page, 'name,external_id,email\nSonal Imported Again,register:200,sonal.new@example.com');
  await expect(page.getByText('Proposed match', { exact: true })).toBeVisible();
  await page.getByLabel('Decision for row 2', { exact: true }).selectOption(`update:${customerId}`);
  await page.getByRole('button', { name: 'Apply reviewed changes' }).click();
  await expect(page.getByText('Import applied: 0 added, 1 updated, 0 skipped.', { exact: true })).toBeVisible();
  await page.goto(`/dashboard/${businessId}/customers`);
  await page.getByLabel('Find customers').fill('sonal.new@example.com');
  await expect(page.getByRole('link', { name: 'Sonal Imported Again', exact: true })).toHaveCount(1);
  await page.getByRole('link', { name: 'Sonal Imported Again', exact: true }).click();
  await expect(page).toHaveURL(`/dashboard/${businessId}/customers/${customerId}`);
  await expect(page.getByText('9000017722', { exact: true })).toBeVisible();
  await expect(page.getByText('Keep this note.', { exact: true })).toBeVisible();
});

test('shared phones and duplicate people require explicit decisions while invalid rows stay out of the directory', async ({ page }) => {
  const owner = await signIn(page, 'a');
  const businessId = owner.businessId as Id<'businesses'>;
  const client = await directClient(page);
  const fields = { businessId, phone: '9000099900', email: '', notes: '' };
  const first = await client.mutation(api.customers.create, { ...fields, name: 'Ira Shared' });
  const second = await client.mutation(api.customers.create, { ...fields, name: 'Jai Shared' });
  for (let i = 0; i < 2; i++) await client.mutation(api.customers.create, { ...fields, name: 'Duplicate Person', phone: '', email: 'twins@example.com' });
  await page.goto(`/dashboard/${businessId}/customers/import`);
  await upload(page, 'external_id,name,phone,email\nshared:third,Kavya Shared,9000099900,\nshared:twins,Duplicate Person,,twins@example.com\ninvalid:name,,9000099900,\ninvalid:email,Invalid Email,,bad-email\ninvalid:phone,Invalid Phone,not-phone,\nrepeat:1,Duplicate Ref One,,\nrepeat:1,Duplicate Ref Two,,');
  await expect(page.getByText('Ambiguous', { exact: true })).toHaveCount(2);
  await expect(page.getByText('Invalid', { exact: true })).toHaveCount(5);
  await expect(page.getByLabel('Decision for row 4', { exact: true })).toBeDisabled();
  const importId = new URL(page.url()).searchParams.get('preview') as Id<'customerImports'>;
  await expect(client.mutation(api.customerImports.apply, { businessId, importId, decisions: [{ row: 2, action: 'add' }, { row: 5, action: 'add' }] })).rejects.toThrow(/permitted action/);
  // Atomic rejection leaves even the valid first row unapplied.
  await page.goto(`/dashboard/${businessId}/customers`);
  await page.getByLabel('Find customers').fill('Kavya');
  await expect(page.getByText('No matching customers.', { exact: true })).toBeVisible();
  await page.goto(`/dashboard/${businessId}/customers/import?preview=${importId}`);
  await page.getByLabel('Decision for row 2', { exact: true }).selectOption('add');
  await page.getByRole('button', { name: 'Apply reviewed changes' }).click();
  await expect(page.getByText('Import applied: 1 added, 0 updated, 6 skipped.', { exact: true })).toBeVisible();
  await page.goto(`/dashboard/${businessId}/customers`);
  await page.getByLabel('Find customers').fill('9000099900');
  for (const name of ['Ira Shared', 'Jai Shared', 'Kavya Shared']) await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  for (const customerId of [first, second]) {
    await page.goto(`/dashboard/${businessId}/customers/${customerId}`);
    await expect(page.getByText('No notes', { exact: true })).toBeVisible();
  }
  await page.goto(`/dashboard/${businessId}/customers`);
  await page.getByLabel('Find customers').fill('Ref');
  await expect(page.getByText('No matching customers.', { exact: true })).toBeVisible();
});

test('a concurrent owner edit invalidates the preview and refresh requires a new review', async ({ page, browser }) => {
  test.setTimeout(60000);
  const owner = await signIn(page, 'a');
  const businessId = owner.businessId as Id<'businesses'>;
  const client = await directClient(page);
  const customerId = await client.mutation(api.customers.create, { businessId, name: 'Maya Concurrent', phone: '', email: '', notes: 'Original note.' });
  await page.goto(`/dashboard/${businessId}/customers/import`);
  await upload(page, `external_id,name,notes,customer_id\nstale:1,Maya Concurrent,Reviewed spreadsheet note.,${customerId}`);
  const importId = new URL(page.url()).searchParams.get('preview') as Id<'customerImports'>;
  await page.getByLabel('Decision for row 2', { exact: true }).selectOption(`update:${customerId}`);
  const otherContext = await browser.newContext();
  try {
    const otherPage = await otherContext.newPage();
    await signIn(otherPage, 'a');
    await otherPage.goto(`/dashboard/${businessId}/customers/${customerId}`);
    await otherPage.getByRole('button', { name: 'Edit customer', exact: true }).click();
    await otherPage.getByLabel('Notes (optional)').fill('Newer owner note.');
    await otherPage.getByRole('button', { name: 'Save customer', exact: true }).click();
    await expect(otherPage.getByText('Newer owner note.', { exact: true })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'Customer records changed' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply reviewed changes' })).toBeDisabled();
    await expect(client.mutation(api.customerImports.apply, { businessId, importId, decisions: [{ row: 2, action: 'update', customerId }] })).rejects.toThrow(/changed.*Refresh preview/);
    await otherPage.reload();
    await expect(otherPage.getByText('Newer owner note.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Refresh preview', exact: true }).click();
    await expect(page).not.toHaveURL(new RegExp(`preview=${importId}$`));
    await expect(page.getByText('Newer owner note.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Decision for row 2', { exact: true })).toHaveValue('skip');
    await expect(page.getByRole('button', { name: 'Apply reviewed changes' })).toBeDisabled();
    await page.getByLabel('Decision for row 2', { exact: true }).selectOption(`update:${customerId}`);
    await page.getByRole('button', { name: 'Apply reviewed changes' }).click();
    await expect(page.getByText('Import applied: 0 added, 1 updated, 0 skipped.', { exact: true })).toBeVisible();
    await otherPage.reload();
    await expect(otherPage.getByText('Reviewed spreadsheet note.', { exact: true })).toBeVisible();
  } finally { await otherContext.close(); }
});

test('independent owners cannot access imports or tamper with business and customer references', async ({ page, browser }) => {
  test.setTimeout(60000);
  const contextB = await browser.newContext();
  const outsiderContext = await browser.newContext();
  try {
    const pageB = await contextB.newPage();
    const outsiderPage = await outsiderContext.newPage();
    const [a, b] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b')]);
    const [clientA, clientB] = await Promise.all([directClient(page), directClient(pageB)]);
    const businessA = a.businessId as Id<'businesses'>, businessB = b.businessId as Id<'businesses'>;
    const fields = { phone: '', email: '', notes: '' };
    const [customerA, customerB] = await Promise.all([
      clientA.mutation(api.customers.create, { ...fields, businessId: businessA, name: 'Aster Private' }),
      clientB.mutation(api.customers.create, { ...fields, businessId: businessB, name: 'Birch Private' }),
    ]);
    const csvA = 'external_id,name\nshared-reference,Aster Imported';
    const csvB = 'external_id,name\nshared-reference,Birch Imported';
    const [importA, importB] = await Promise.all([
      clientA.mutation(api.customerImports.preview, { businessId: businessA, csv: csvA }),
      clientB.mutation(api.customerImports.preview, { businessId: businessB, csv: csvB }),
    ]);
    for (const { client, own, other, ownImport, otherImport, otherCustomer, ownPage, otherName } of [
      { client: clientA, own: businessA, other: businessB, ownImport: importA, otherImport: importB, otherCustomer: customerB, ownPage: page, otherName: 'Birch Imported' },
      { client: clientB, own: businessB, other: businessA, ownImport: importB, otherImport: importA, otherCustomer: customerA, ownPage: pageB, otherName: 'Aster Imported' },
    ]) {
      await expect(client.mutation(api.customerImports.preview, { businessId: other, csv: csvA })).rejects.toThrow(/unavailable to your account/);
      await expect(client.query(api.customerImports.get, { businessId: other, importId: otherImport })).rejects.toThrow(/unavailable to your account/);
      await expect(client.mutation(api.customerImports.apply, { businessId: other, importId: otherImport, decisions: [{ row: 2, action: 'add' }] })).rejects.toThrow(/unavailable to your account/);
      await expect(client.query(api.customerImports.get, { businessId: own, importId: otherImport })).rejects.toThrow(/Import unavailable/);
      await expect(client.mutation(api.customerImports.apply, { businessId: own, importId: otherImport, decisions: [{ row: 2, action: 'add' }] })).rejects.toThrow(/Import unavailable/);
      await expect(client.mutation(api.customerImports.apply, { businessId: own, importId: ownImport, decisions: [{ row: 2, action: 'update', customerId: otherCustomer }] })).rejects.toThrow(/Customer unavailable/);
      const invalid = await client.mutation(api.customerImports.preview, { businessId: own, csv: `external_id,name,customer_id\nforeign,Foreign Attempt,${otherCustomer}` });
      await ownPage.goto(`/dashboard/${own}/customers/import?preview=${invalid}`);
      await expect(ownPage.getByText('Invalid', { exact: true })).toBeVisible();
      await expect(ownPage.getByRole('link', { name: /Aster Private|Birch Private/ })).toHaveCount(0);
      await expect(client.mutation(api.customerImports.apply, { businessId: own, importId: invalid, decisions: [{ row: 2, action: 'update', customerId: otherCustomer }] })).rejects.toThrow(/permitted action/);
      await ownPage.goto(`/dashboard/${other}/customers/import?preview=${otherImport}`);
      await expect(ownPage.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
      await expect(ownPage.getByText(otherName, { exact: true })).toHaveCount(0);
      await ownPage.goto(`/dashboard/${other}/customers/import`);
      await expect(ownPage.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
      await expect(ownPage.getByLabel('Customer CSV file')).toHaveCount(0);
    }
    await signIn(outsiderPage, 'outsider');
    const outsider = await directClient(outsiderPage);
    if (!process.env.CONVEX_E2E_URL) throw new Error('Run the isolated end-to-end wrapper.');
    for (const client of [new ConvexHttpClient(process.env.CONVEX_E2E_URL), outsider]) {
      await expect(client.mutation(api.customerImports.preview, { businessId: businessA, csv: csvA })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.customerImports.get, { businessId: businessA, importId: importA })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.customerImports.apply, { businessId: businessA, importId: importA, decisions: [{ row: 2, action: 'add' }] })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    // The same source reference belongs independently to each business.
    await Promise.all([
      clientA.mutation(api.customerImports.apply, { businessId: businessA, importId: importA, decisions: [{ row: 2, action: 'add' }] }),
      clientB.mutation(api.customerImports.apply, { businessId: businessB, importId: importB, decisions: [{ row: 2, action: 'add' }] }),
    ]);
    for (const { ownPage, businessId, ownName, otherName } of [
      { ownPage: page, businessId: businessA, ownName: 'Aster Imported', otherName: 'Birch Imported' },
      { ownPage: pageB, businessId: businessB, ownName: 'Birch Imported', otherName: 'Aster Imported' },
    ]) {
      await ownPage.goto(`/dashboard/${businessId}/customers`);
      await ownPage.getByLabel('Find customers').fill(ownName.split(' ')[0]);
      await expect(ownPage.getByRole('link', { name: ownName, exact: true })).toBeVisible();
      await ownPage.getByLabel('Find customers').fill(otherName.split(' ')[0]);
      await expect(ownPage.getByText('No matching customers.', { exact: true })).toBeVisible();
    }
  } finally { await contextB.close(); await outsiderContext.close(); }
});

test('revoking owner membership removes an open import and denies every subsequent operation', async ({ page }) => {
  const owner = await signIn(page, 'b');
  const businessId = owner.businessId as Id<'businesses'>;
  const client = await directClient(page);
  const csv = 'external_id,name\nrevoked:1,Revoked Imported Person';
  const importId = await client.mutation(api.customerImports.preview, { businessId, csv });
  await page.goto(`/dashboard/${businessId}/customers/import?preview=${importId}`);
  await expect(page.getByRole('heading', { name: 'Review customer import' })).toBeVisible();
  try {
    await ownerAccess(owner, false);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
    await expect(page.getByText('Row 2: Revoked Imported Person', { exact: true })).toHaveCount(0);
    await expect(client.mutation(api.customerImports.preview, { businessId, csv })).rejects.toThrow(/unavailable to your account/);
    await expect(client.query(api.customerImports.get, { businessId, importId })).rejects.toThrow(/unavailable to your account/);
    await expect(client.mutation(api.customerImports.apply, { businessId, importId, decisions: [{ row: 2, action: 'add' }] })).rejects.toThrow(/unavailable to your account/);
  } finally { await ownerAccess(owner, true); }
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Review customer import' })).toBeVisible();
  await page.getByLabel('Decision for row 2', { exact: true }).selectOption('add');
  await page.getByRole('button', { name: 'Apply reviewed changes' }).click();
  await expect(page.getByText('Import applied: 1 added, 0 updated, 0 skipped.', { exact: true })).toBeVisible();
});

test('concurrent apply and conflicting row decisions preserve accepted records without duplicates', async ({ page }) => {
  const owner = await signIn(page, 'a');
  const businessId = owner.businessId as Id<'businesses'>;
  const client = await directClient(page);
  const csv = 'external_id,name\nrace:1,Anaya Atomic';
  const [first, second] = await Promise.all([
    client.mutation(api.customerImports.preview, { businessId, csv }),
    client.mutation(api.customerImports.preview, { businessId, csv }),
  ]);
  const decisions = [{ row: 2, action: 'add' as const }];
  const results = await Promise.allSettled([
    client.mutation(api.customerImports.apply, { businessId, importId: first, decisions }),
    client.mutation(api.customerImports.apply, { businessId, importId: second, decisions }),
  ]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
  const rejected = results.find(result => result.status === 'rejected') as PromiseRejectedResult;
  expect(String(rejected.reason)).toContain('Customer records changed');
  const winner = results[0].status === 'fulfilled' ? first : second;
  const retry = await Promise.all([
    client.mutation(api.customerImports.apply, { businessId, importId: winner, decisions }),
    client.mutation(api.customerImports.apply, { businessId, importId: winner, decisions }),
  ]);
  expect(retry).toEqual([{ added: 1, updated: 0, skipped: 0 }, { added: 1, updated: 0, skipped: 0 }]);
  await page.goto(`/dashboard/${businessId}/customers`);
  await page.getByLabel('Find customers').fill('Anaya');
  await expect(page.getByRole('link', { name: 'Anaya Atomic', exact: true })).toHaveCount(1);
  await page.getByRole('link', { name: 'Anaya Atomic', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/dashboard/${businessId}/customers/[a-zA-Z0-9]+$`));
  const customerId = new URL(page.url()).pathname.split('/').at(-1) as Id<'customers'>;
  const conflicting = await client.mutation(api.customerImports.preview, { businessId, csv: `external_id,name,notes,customer_id\nconflict:1,Anaya Wrong,First overwrite,${customerId}\nconflict:2,Anaya Wrong,Second overwrite,${customerId}` });
  await expect(client.mutation(api.customerImports.apply, { businessId, importId: conflicting, decisions: [{ row: 2, action: 'update', customerId }, { row: 3, action: 'update', customerId }] })).rejects.toThrow(/Two rows target the same customer/);
  await expect(client.mutation(api.customerImports.apply, { businessId, importId: conflicting, decisions: [{ row: 2, action: 'update', customerId }, { row: 2, action: 'update', customerId }] })).rejects.toThrow(/Review each row once/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Anaya Atomic', exact: true })).toBeVisible();
  await expect(page.getByText('No notes', { exact: true })).toBeVisible();
  // An accepted source reference cannot be rebound to a different existing person.
  const other = await client.mutation(api.customers.create, { businessId, name: 'Other Atomic', phone: '', email: '', notes: '' });
  const rebound = await client.mutation(api.customerImports.preview, { businessId, csv: `external_id,name,customer_id\nrace:1,Other Atomic,${other}` });
  await page.goto(`/dashboard/${businessId}/customers/import?preview=${rebound}`);
  await expect(page.getByText('Invalid', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply reviewed changes' })).toBeDisabled();
});

test('CSV errors are actionable and reordered quoted UTF-8 data persists with leading zeroes', async ({ page }) => {
  const owner = await signIn(page, 'a');
  const businessId = owner.businessId as Id<'businesses'>;
  const client = await directClient(page);
  await page.goto(`/dashboard/${businessId}/customers/import`);
  await page.getByLabel('Customer CSV file').setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('name,email\nUnknown,unknown@example.com') });
  await page.getByRole('button', { name: 'Preview import', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'external_id and name are required' })).toBeVisible();
  for (const csv of [
    'external_id,name,name\na,Duplicate,Duplicate',
    'external_id,name,unknown\na,Unknown,value',
    'external_id,name\na,"Unclosed',
    'external_id,name\na,"Closed"suffix',
  ]) await expect(client.mutation(api.customerImports.preview, { businessId, csv })).rejects.toThrow(/unique headers|Malformed CSV/);
  await expect(client.mutation(api.customerImports.preview, { businessId, csv: 'x'.repeat(128 * 1024 + 1) })).rejects.toThrow(/128 KiB/);
  await expect(client.mutation(api.customerImports.preview, { businessId, csv: 'external_id,name\n' + Array.from({ length: 101 }, (_, i) => `too-many:${i},Person ${i}`).join('\n') })).rejects.toThrow(/between 1 and 100/);
  await upload(page, '\uFEFFnotes,name,external_id,phone\r\n"First line\nSecond ""quoted"" line","Nalini, Rao",format:1,0091001234\r\n');
  await expect(page.getByRole('heading', { name: 'Row 2: Nalini, Rao', exact: true })).toBeVisible();
  await page.getByLabel('Decision for row 2', { exact: true }).selectOption('add');
  await page.getByRole('button', { name: 'Apply reviewed changes' }).click();
  await expect(page.getByText('Import applied: 1 added, 0 updated, 0 skipped.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All customers', exact: true }).click();
  await page.getByLabel('Find customers').fill('0091001234');
  await page.getByRole('link', { name: 'Nalini, Rao', exact: true }).click();
  await expect(page.getByText('First line Second "quoted" line', { exact: true })).toBeVisible();
  await expect(page.getByText('0091001234', { exact: true })).toBeVisible();
});
