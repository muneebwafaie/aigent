import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { ConvexHttpClient } from 'convex/browser';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

async function upload(page: Page, csv: string) {
  await page.getByLabel('Assortment CSV file').setInputFiles({ name: 'assortment.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByLabel('Map product key', { exact: true })).toBeVisible();
}

test('mapped spreadsheet rows become persisted private drafts with reviewed total online allocations', async ({ page }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>;
  const client = await directClient(page);
  await page.goto(`/dashboard/${businessId}/products`);
  await page.getByRole('link', { name: 'Import spreadsheet', exact: true }).click();
  await upload(page, '\uFEFFStyle,SKU,Title,Details,Size,Shade,Rupees,Online\r\nshirt,001,"Linen, summer","Soft ""linen""\nCoconut buttons",M,Blue,1299.50,5\r\nshirt,002,"Linen, summer","Soft ""linen""\nCoconut buttons",L,Blue,1299.50,3\r\nscarf,003,Silk scarf,Handwoven,One,Red,799,2');
  for (const [field, header] of [['product key', 'Style'], ['variant key', 'SKU'], ['name', 'Title'], ['description', 'Details'], ['size', 'Size'], ['color', 'Shade'], ['shared price', 'Rupees'], ['online total', 'Online']]) {
    await page.getByLabel(`Map ${field}`, { exact: true }).selectOption({ label: header });
  }
  await page.getByRole('button', { name: 'Preview import', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review assortment import' })).toBeVisible();
  await expect(page.getByText('Addition', { exact: true })).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Apply reviewed changes' })).toBeDisabled();
  const url = page.url();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Review assortment import' })).toBeVisible();
  expect((await client.query(api.products.list, { businessId, paginationOpts: { numItems: 20, cursor: null } })).page).toHaveLength(0);
  for (const row of [2, 3, 4]) {
    await page.getByLabel(`Decision for row ${row}`, { exact: true }).selectOption('apply');
    await page.getByLabel(`Review online total for row ${row}`, { exact: true }).check();
  }
  await page.getByRole('button', { name: 'Apply reviewed changes' }).click();
  await expect(page.getByText('Import applied: 3 rows applied, 0 skipped.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Import applied: 3 rows applied, 0 skipped.', { exact: true })).toBeVisible();
  const products = (await client.query(api.products.list, { businessId, paginationOpts: { numItems: 20, cursor: null } })).page;
  expect(products).toHaveLength(2);
  expect(products.every(p => !p.isPublished)).toBe(true);
  const shirt = products.find(p => p.name === 'Linen, summer')!;
  const draft = await client.query(api.products.get, { businessId, productId: shirt.productId });
  expect(draft.description).toBe('Soft "linen"\nCoconut buttons');
  expect(draft.variants).toHaveLength(2);
  const reference = { businessId, productId: shirt.productId, variantId: draft.variants[0].id };
  expect(await client.query(api.stock.get, reference)).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5, revision: 1 });
  await page.goto(`/dashboard/${businessId}/products`);
  await page.getByRole('button', { name: 'Edit Linen, summer', exact: true }).click();
  await expect(page.getByLabel('Shared price (INR)', { exact: true })).toHaveValue('1299.50');
  await page.goto(url);
  await expect(page.getByText('Import applied: 3 rows applied, 0 skipped.', { exact: true })).toBeVisible();
});

function standardMapping(csv: string) {
  const headers = csv.split('\n')[0].replace(/^\uFEFF/, '').split(',');
  return Object.fromEntries(headers.map((field, index) => [field, index]));
}
const paginationOpts = { numItems: 20, cursor: null };
async function previewCsv(client: ConvexHttpClient, businessId: Id<'businesses'>, csv: string) {
  return client.mutation(api.assortmentImports.preview, { businessId, csv, mapping: standardMapping(csv) });
}
async function applyAll(client: ConvexHttpClient, businessId: Id<'businesses'>, importId: Id<'assortmentImports'>, stock = true) {
  const batch = await client.query(api.assortmentImports.get, { businessId, importId });
  const decisions = batch.rows.map(row => ({ row: row.row, action: ['addition', 'match'].includes(row.kind) ? 'apply' as const : 'skip' as const, stockReviewed: stock && !!row.online_total && ['addition', 'match'].includes(row.kind) }));
  return client.mutation(api.assortmentImports.apply, { businessId, importId, decisions });
}

test('representative corrections and reimport keep stable products, variants and set totals without replaying stock', async ({ page }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  const csv = await readFile('public/assortment-import.csv', 'utf8');
  await page.goto(`/dashboard/${businessId}/products/import`);
  await upload(page, csv);
  await page.getByRole('button', { name: 'Preview import', exact: true }).click();
  await expect(page.getByText('Addition', { exact: true })).toHaveCount(4);
  await expect(page.getByText('Invalid', { exact: true })).toHaveCount(1);
  await expect(page.getByLabel('Decision for row 6', { exact: true })).toBeDisabled();
  for (const row of [2, 3, 4, 5]) {
    await page.getByLabel(`Decision for row ${row}`, { exact: true }).selectOption('apply');
    await page.getByLabel(`Review online total for row ${row}`, { exact: true }).check();
  }
  await page.getByRole('button', { name: 'Apply reviewed changes' }).click();
  await expect(page.getByText('Import applied: 4 rows applied, 1 skipped.', { exact: true })).toBeVisible();
  const products = (await client.query(api.products.list, { businessId, paginationOpts })).page;
  expect(products).toHaveLength(3);
  const shirt = products.find(p => p.name === 'Linen, summer')!;
  const before = await client.query(api.products.get, { businessId, productId: shirt.productId });
  const reference = { businessId, productId: shirt.productId, variantId: before.variants[0].id };
  const correctedCsv = await readFile('public/assortment-corrections.csv', 'utf8');
  await page.getByRole('link', { name: 'Start another import', exact: true }).click();
  await upload(page, correctedCsv);
  await page.getByRole('button', { name: 'Preview import', exact: true }).click();
  await expect(page.getByText('Matched update', { exact: true })).toHaveCount(4);
  await expect(page.getByText('Addition', { exact: true })).toHaveCount(1);
  for (const row of [2, 3, 4, 5, 6]) {
    await page.getByLabel(`Decision for row ${row}`, { exact: true }).selectOption('apply');
    await page.getByLabel(`Review online total for row ${row}`, { exact: true }).check();
  }
  const importId = new URL(page.url()).searchParams.get('preview') as Id<'assortmentImports'>;
  await page.getByRole('button', { name: 'Apply reviewed changes' }).click();
  await expect(page.getByText('Import applied: 5 rows applied, 0 skipped.', { exact: true })).toBeVisible();
  const after = await client.query(api.products.get, { businessId, productId: shirt.productId });
  expect(after.name).toBe('Linen, summer — corrected');
  expect(after.variants.map(v => v.id)).toEqual(before.variants.map(v => v.id));
  expect((await client.query(api.products.list, { businessId, paginationOpts })).page).toHaveLength(3);
  expect(await client.query(api.stock.get, reference)).toMatchObject({ allocatedQuantity: 4, availableQuantity: 4, committedQuantity: 0, revision: 2 });
  const history = await client.query(api.stock.history, { ...reference, paginationOpts });
  expect(history.page.map(m => [m.reason, m.allocatedBefore, m.allocatedAfter])).toEqual([['correction', 5, 4], ['opening', 0, 5]]);
  // Exact concurrent retries of the applied batch cannot add a movement or write drafts again.
  await Promise.all([applyAll(client, businessId, importId), applyAll(client, businessId, importId)]);
  expect(await client.query(api.stock.history, { ...reference, paginationOpts })).toEqual(history);
  expect((await client.query(api.products.get, { businessId, productId: shirt.productId })).revision).toBe(after.revision);
  const repeat = await previewCsv(client, businessId, correctedCsv);
  expect((await client.query(api.assortmentImports.get, { businessId, importId: repeat })).rows.every(row => row.kind === 'match')).toBe(true);
  await applyAll(client, businessId, repeat);
  expect((await client.query(api.stock.get, reference)).availableQuantity).toBe(4);
  expect((await client.query(api.products.list, { businessId, paginationOpts })).page).toHaveLength(3);
  expect((await client.query(api.products.get, { businessId, productId: shirt.productId })).variants.map(v => v.id)).toEqual(before.variants.map(v => v.id));
  const current = await client.query(api.products.get, { businessId, productId: shirt.productId });
  await client.mutation(api.products.save, { businessId, productId: current.productId, revision: current.revision, name: current.name, description: current.description, pricePaise: current.pricePaise, photoIds: current.photoIds, variants: current.variants.slice(1) });
  const restore = await previewCsv(client, businessId, correctedCsv);
  await applyAll(client, businessId, restore);
  const restored = await client.query(api.products.get, { businessId, productId: shirt.productId });
  expect(new Set(restored.variants.map(v => v.id))).toEqual(new Set(before.variants.map(v => v.id)));
  expect((await client.query(api.stock.get, reference)).availableQuantity).toBe(4);
  const retryBatch = await client.query(api.assortmentImports.get, { businessId, importId });
  await expect(client.mutation(api.assortmentImports.apply, { businessId, importId, decisions: retryBatch.rows.map(row => ({ row: row.row, action: 'skip' as const, stockReviewed: false })) })).rejects.toThrow(/different decisions/);
});

test('stock and content changes in another owner session invalidate reviews atomically and refreshed decisions start skipped', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  const initial = 'product_key,variant_key,name,size,color,online_total\nconcurrent,001,Concurrent shirt,M,Blue,5';
  await applyAll(client, businessId, await previewCsv(client, businessId, initial));
  const product = (await client.query(api.products.list, { businessId, paginationOpts })).page[0];
  const draft = await client.query(api.products.get, { businessId, productId: product.productId });
  const reference = { businessId, productId: product.productId, variantId: draft.variants[0].id };
  const csv = 'product_key,variant_key,name,size,color,online_total\nnew,002,Must stay absent,M,White,2\nconcurrent,001,Spreadsheet edit,M,Blue,3';
  let importId = await previewCsv(client, businessId, csv);
  await page.goto(`/dashboard/${businessId}/products/import?preview=${importId}`);
  await page.getByLabel('Decision for row 3', { exact: true }).selectOption('apply');
  await page.getByLabel('Review online total for row 3', { exact: true }).check();
  const context = await browser.newContext();
  try {
    const otherPage = await context.newPage(); await signIn(otherPage, 'a');
    const other = await directClient(otherPage);
    await other.mutation(api.stock.adjust, { ...reference, reason: 'restock', quantity: 2, note: 'Concurrent count', operationId: crypto.randomUUID(), expectedRevision: 1 });
    await expect(page.getByRole('alert').filter({ hasText: 'Catalog or stock changed' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply reviewed changes' })).toBeDisabled();
    await expect(applyAll(client, businessId, importId)).rejects.toThrow(/changed.*Refresh preview/);
    expect((await client.query(api.products.list, { businessId, paginationOpts })).page).toHaveLength(1);
    expect((await client.query(api.stock.get, reference)).availableQuantity).toBe(7);
    await page.getByRole('button', { name: 'Refresh preview', exact: true }).click();
    await expect(page.getByLabel('Decision for row 3', { exact: true })).toHaveValue('skip');
    await expect(page.getByLabel('Review online total for row 3', { exact: true })).not.toBeChecked();
    importId = new URL(page.url()).searchParams.get('preview') as Id<'assortmentImports'>;
    await other.mutation(api.products.save, { businessId, productId: draft.productId, revision: draft.revision, name: 'Newer owner content', description: 'Keep this newer edit', variants: draft.variants });
    await expect(page.getByRole('alert').filter({ hasText: 'Catalog or stock changed' })).toBeVisible();
    await expect(applyAll(client, businessId, importId)).rejects.toThrow(/changed.*Refresh preview/);
    expect((await client.query(api.products.get, { businessId, productId: product.productId })).description).toBe('Keep this newer edit');
    expect((await client.query(api.products.list, { businessId, paginationOpts })).page).toHaveLength(1);
    expect((await client.query(api.stock.history, { ...reference, paginationOpts })).page).toHaveLength(2);
    const fresh = await previewCsv(client, businessId, csv);
    await applyAll(client, businessId, fresh, false);
    expect((await client.query(api.stock.get, reference)).availableQuantity).toBe(7);
    expect((await client.query(api.products.get, { businessId, productId: product.productId })).name).toBe('Spreadsheet edit');
  } finally { await context.close(); }
});

test('reviewed import changes live availability while published commerce and media snapshots stay intact', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: false, forms: false } });
  const capability = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: capability.revision });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Import shop', description: '', contact: '' });
  await client.mutation(api.sites.saveHostname, { businessId, hostname: 'import-snapshot.localhost' });
  await client.mutation(api.sites.publish, { businessId });
  const site = await client.query(api.sites.getDraft, { businessId });
  const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGMQCVgARAwQCgAaTgQRq9PA1wAAAABJRU5ErkJggg==', 'base64');
  const uploadResult = await request.post(`${site.mediaBase}/media/upload?businessId=${businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: png });
  expect(uploadResult.status()).toBe(201);
  const mediaId = (await uploadResult.json()).mediaId as Id<'media'>;
  const draft = await client.mutation(api.products.save, { businessId, name: 'Published shirt', description: 'Published commercial details', pricePaise: 100000, photoIds: [mediaId], variants: [{ size: 'M', color: 'Blue', priceOverridePaise: 110000 }, { size: 'L', color: 'White' }] });
  await client.mutation(api.products.review, { businessId, productId: draft.productId });
  await client.mutation(api.products.publish, { businessId, productId: draft.productId, revision: draft.revision });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const readPublic = () => anonymous.query(api.products.published, { businessId, hostname: 'import-snapshot.localhost', paginationOpts });
  const before = await readPublic();
  const visitor = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const storefront = await visitor.newPage();
    await storefront.goto('http://import-snapshot.localhost:3000');
    const listing = storefront.getByRole('article', { name: 'Published shirt', exact: true });
    await listing.getByLabel('Size and color', { exact: true }).selectOption(draft.variants[0].id);
    await expect(listing.getByText('Available online: 0', { exact: true })).toBeVisible();
    const csv = `product_key,variant_key,name,description,size,color,shared_price,price_override,online_total,product_id,variant_id\npublished,001,PRIVATE future shirt,PRIVATE description,XL,Green,2000,inherit,6,${draft.productId},${draft.variants[0].id}\nprivate,002,PRIVATE new scarf,PRIVATE new description,One,Red,800,,9,,`;
    const importId = await previewCsv(client, businessId, csv);
    await applyAll(client, businessId, importId);
    await expect(listing.getByText('Available online: 6', { exact: true })).toBeVisible();
    await expect(listing).toContainText('Published commercial details');
    await expect(listing).toContainText('₹1,100.00');
    await expect(listing.getByRole('img')).toHaveCount(1);
    expect((await request.get(`${site.mediaBase}/media/published?businessId=${businessId}&mediaId=${mediaId}&hostname=import-snapshot.localhost`)).status()).toBe(200);
    const expected = before.page[0];
    expected.variants[0].availableQuantity = 6;
    expect((await readPublic()).page).toEqual([expected]);
    expect(JSON.stringify((await readPublic()).page)).not.toMatch(/PRIVATE|product_key|variant_key|committedQuantity|revision/);
    const imported = await client.query(api.products.get, { businessId, productId: draft.productId });
    expect(imported.photoIds).toEqual([mediaId]);
    expect(imported.variants.map(v => v.id)).toEqual(draft.variants.map(v => v.id));
    expect(imported.variants[0]).toMatchObject({ size: 'XL', color: 'Green' });
    expect(imported.variants[0].priceOverridePaise).toBeUndefined();
    expect(imported.pricePaise).toBe(200000);
    await expect(client.mutation(api.products.publish, { businessId, productId: draft.productId, revision: imported.revision })).rejects.toThrow(/Review the current saved product/);
    // A later content edit, then a lost-response retry of import, leaves that edit and stock intact.
    await client.mutation(api.products.save, { businessId, productId: imported.productId, revision: imported.revision, name: 'Later draft', description: imported.description, pricePaise: imported.pricePaise, photoIds: imported.photoIds, variants: imported.variants });
    await applyAll(client, businessId, importId);
    expect((await client.query(api.products.get, { businessId, productId: draft.productId })).name).toBe('Later draft');
    expect((await readPublic()).page).toEqual([expected]);
  } finally { await visitor.close(); }
});

test('ambiguous, unmatched, invalid and conflicting CSV rows cannot silently create or overwrite merchandise', async ({ page }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  const fields = { businessId, name: 'Duplicate shirt', description: '', variants: [{ size: 'M', color: 'Blue' }] };
  const first = await client.mutation(api.products.save, fields);
  await client.mutation(api.products.save, fields);
  const csv = 'product_key,variant_key,name,size,color,online_total,intent\nambiguous,001,Duplicate shirt,M,Blue,2,\nunmatched,002,Unknown shirt,M,Blue,2,update\ninvalid,003,Bad count,M,Blue,-1,\nduplicate,004,Repeated key,M,Blue,2,\nduplicate,004,Repeated key,L,Blue,2,\nvalid,005,Good addition,M,Blue,3,';
  const importId = await previewCsv(client, businessId, csv);
  await page.goto(`/dashboard/${businessId}/products/import?preview=${importId}`);
  for (const kind of ['Ambiguous', 'Unmatched']) await expect(page.getByText(kind, { exact: true })).toHaveCount(1);
  await expect(page.getByText('Invalid', { exact: true })).toHaveCount(3);
  await expect(page.getByText('Addition', { exact: true })).toHaveCount(1);
  const batch = await client.query(api.assortmentImports.get, { businessId, importId });
  const rejected = batch.rows.map(row => ({ row: row.row, action: row.row === 7 || row.row === 3 ? 'apply' as const : 'skip' as const, stockReviewed: row.row === 7 }));
  // Input order does not grant a caller a way to bypass the reviewed row's classification.
  await expect(client.mutation(api.assortmentImports.apply, { businessId, importId, decisions: rejected })).rejects.toThrow(/permitted action/);
  expect((await client.query(api.products.list, { businessId, paginationOpts })).page).toHaveLength(2);
  await applyAll(client, businessId, importId);
  expect((await client.query(api.products.list, { businessId, paginationOpts })).page).toHaveLength(3);
  // Explicit IDs resolve an ambiguous first-time name match without replacing the second product.
  const resolved = await previewCsv(client, businessId, `product_key,variant_key,name,size,color,product_id,variant_id\nambiguous,001,Resolved shirt,M,Blue,${first.productId},${first.variants[0].id}`);
  expect((await client.query(api.assortmentImports.get, { businessId, importId: resolved })).rows[0].kind).toBe('match');
  await applyAll(client, businessId, resolved);
  expect((await client.query(api.products.get, { businessId, productId: first.productId })).name).toBe('Resolved shirt');
  for (const badCsv of ['product_key,product_key\na,b', 'product_key,variant_key,name,size,color\na,b,"Unclosed,M,Blue', 'product_key,variant_key,name,size,color\na,b,"Closed"suffix,M,Blue']) {
    await expect(previewCsv(client, businessId, badCsv)).rejects.toThrow(/unique|Malformed CSV/);
  }
  await expect(client.mutation(api.assortmentImports.preview, { businessId, csv: 'x'.repeat(128 * 1024 + 1), mapping: { product_key: 0, variant_key: 1, name: 2, size: 3, color: 4 } })).rejects.toThrow(/128 KiB/);
  await expect(previewCsv(client, businessId, 'product_key,variant_key,name,size,color\n' + Array.from({ length: 101 }, (_, i) => `p${i},v${i},Name ${i},M,Blue`).join('\n'))).rejects.toThrow(/between 1 and 100/);
  await expect(client.mutation(api.assortmentImports.preview, { businessId, csv: 'A,B,C,D,E\na,b,Name,M,Blue', mapping: { product_key: 0, variant_key: 0, name: 2, size: 3, color: 4 } })).rejects.toThrow(/Map each selected column once/);
  const conflict = await previewCsv(client, businessId, `product_key,variant_key,name,size,color,product_id,variant_id\none,one,Conflict,M,Blue,${first.productId},${first.variants[0].id}\ntwo,two,Other conflict,L,Red,${first.productId},${first.variants[0].id}`);
  expect((await client.query(api.assortmentImports.get, { businessId, importId: conflict })).rows.every(row => row.kind === 'invalid')).toBe(true);
});

test('imports independently enforce active ownership and actual A/B product and variant references', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const contextB = await browser.newContext(), outsiderContext = await browser.newContext();
  let ownerA: Awaited<ReturnType<typeof provisionCapabilityBusiness>> | undefined;
  try {
    const pageB = await contextB.newPage(), outsiderPage = await outsiderContext.newPage();
    const [a, b] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b'), signIn(outsiderPage, 'outsider')]);
    ownerA = await provisionCapabilityBusiness(a);
    const ownerB = await provisionCapabilityBusiness(b);
    const aId = ownerA.businessId as Id<'businesses'>, bId = ownerB.businessId as Id<'businesses'>;
    const [clientA, clientB, outsider] = await Promise.all([directClient(page), directClient(pageB), directClient(outsiderPage)]);
    const csv = 'product_key,variant_key,name,size,color,online_total\nshared,001,Shared source shirt,M,Blue,4';
    const importA = await previewCsv(clientA, aId, csv), importB = await previewCsv(clientB, bId, csv);
    const decisions = [{ row: 2, action: 'apply' as const, stockReviewed: true }];
    for (const [client, businessId, importId] of [[clientA, bId, importB], [clientB, aId, importA], [outsider, aId, importA], [new ConvexHttpClient(process.env.CONVEX_E2E_URL!), aId, importA]] as const) {
      await expect(previewCsv(client, businessId, csv)).rejects.toThrow(/unavailable to your account|Sign in again/);
      await expect(client.query(api.assortmentImports.get, { businessId, importId })).rejects.toThrow(/unavailable to your account|Sign in again/);
      await expect(client.mutation(api.assortmentImports.apply, { businessId, importId, decisions })).rejects.toThrow(/unavailable to your account|Sign in again/);
    }
    for (const [client, ownId, otherImport] of [[clientA, aId, importB], [clientB, bId, importA]] as const) {
      await expect(client.query(api.assortmentImports.get, { businessId: ownId, importId: otherImport })).rejects.toThrow(/Import unavailable/);
      await expect(client.mutation(api.assortmentImports.apply, { businessId: ownId, importId: otherImport, decisions })).rejects.toThrow(/Import unavailable/);
    }
    await applyAll(clientA, aId, importA); await applyAll(clientB, bId, importB);
    const productA = (await clientA.query(api.products.list, { businessId: aId, paginationOpts })).page[0];
    const productB = (await clientB.query(api.products.list, { businessId: bId, paginationOpts })).page[0];
    const draftA = await clientA.query(api.products.get, { businessId: aId, productId: productA.productId });
    const draftB = await clientB.query(api.products.get, { businessId: bId, productId: productB.productId });
    const anotherA = await clientA.mutation(api.products.save, { businessId: aId, name: 'Other same-business product', description: '', variants: [{ size: 'M', color: 'Blue' }] });
    for (const [productId, variantId] of [[draftB.productId, draftB.variants[0].id], [draftA.productId, draftB.variants[0].id], [draftA.productId, anotherA.variants[0].id]] as const) {
      const invalid = await previewCsv(clientA, aId, `product_key,variant_key,name,size,color,product_id,variant_id\nforeign,foreign,PRIVATE foreign attempt,M,Blue,${productId},${variantId}`);
      const batch = await clientA.query(api.assortmentImports.get, { businessId: aId, importId: invalid });
      expect(batch.rows[0].kind).toBe('invalid');
      expect(batch.rows[0].current).toBeUndefined();
      expect(batch.rows[0].candidates).toEqual([]);
      await expect(clientA.mutation(api.assortmentImports.apply, { businessId: aId, importId: invalid, decisions: [{ row: 2, action: 'apply', stockReviewed: false }] })).rejects.toThrow(/permitted action/);
    }
    const rebound = await previewCsv(clientA, aId, `product_key,variant_key,name,size,color,product_id,variant_id\nshared,001,Rebind attempt,M,Blue,${anotherA.productId},${anotherA.variants[0].id}`);
    expect((await clientA.query(api.assortmentImports.get, { businessId: aId, importId: rebound })).rows[0].kind).toBe('invalid');
    await page.goto(`/dashboard/${bId}/products/import?preview=${importB}`);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
    await expect(page.getByText('Shared source shirt', { exact: true })).toHaveCount(0);
    await page.goto(`/dashboard/${aId}/products/import?preview=${importA}`);
    await expect(page.getByText('Import applied: 1 rows applied, 0 skipped.', { exact: true })).toBeVisible();
    await ownerAccess(ownerA, false);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
    await expect(previewCsv(clientA, aId, csv)).rejects.toThrow(/unavailable to your account/);
    await expect(clientA.query(api.assortmentImports.get, { businessId: aId, importId: importA })).rejects.toThrow(/unavailable to your account/);
    await expect(clientA.mutation(api.assortmentImports.apply, { businessId: aId, importId: importA, decisions })).rejects.toThrow(/unavailable to your account/);
  } finally {
    if (ownerA) await ownerAccess(ownerA, true);
    await contextB.close(); await outsiderContext.close();
  }
});

test('competing reviewed imports and same-preview retries keep one stable assortment and one opening movement', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  const csv = 'product_key,variant_key,name,size,color,online_total\nrace,001,Import race shirt,M,Blue,5';
  const first = await previewCsv(client, businessId, csv), second = await previewCsv(client, businessId, csv);
  const context = await browser.newContext();
  try {
    const otherPage = await context.newPage(); await signIn(otherPage, 'a');
    const other = await directClient(otherPage);
    const outcomes = await Promise.allSettled([applyAll(client, businessId, first), applyAll(other, businessId, second)]);
    expect(outcomes.filter(o => o.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter(o => o.status === 'rejected')).toHaveLength(1);
    const winner = outcomes[0].status === 'fulfilled' ? first : second;
    await Promise.all([applyAll(client, businessId, winner), applyAll(other, businessId, winner)]);
    const products = (await client.query(api.products.list, { businessId, paginationOpts })).page;
    expect(products).toHaveLength(1);
    const draft = await client.query(api.products.get, { businessId, productId: products[0].productId });
    const reference = { businessId, productId: draft.productId, variantId: draft.variants[0].id };
    expect((await client.query(api.stock.get, reference)).availableQuantity).toBe(5);
    expect((await client.query(api.stock.history, { ...reference, paginationOpts })).page).toHaveLength(1);
    // An invalid row later in source order rolls back earlier draft and stock writes.
    const atomic = await previewCsv(client, businessId, 'product_key,variant_key,name,size,color,online_total\nnew,002,Atomic must not persist,M,Red,8\nbad,003,Invalid number,M,Blue,no');
    await expect(client.mutation(api.assortmentImports.apply, { businessId, importId: atomic, decisions: [{ row: 2, action: 'apply', stockReviewed: true }, { row: 3, action: 'apply', stockReviewed: false }] })).rejects.toThrow(/permitted action/);
    expect((await client.query(api.products.list, { businessId, paginationOpts })).page).toHaveLength(1);
    expect((await client.query(api.stock.history, { ...reference, paginationOpts })).page).toHaveLength(1);
  } finally { await context.close(); }
});

test('photo-first regrouping and spreadsheet reimport retain media, variants and stock across both preparation workflows', async ({ page, request }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  const site = await client.query(api.sites.getDraft, { businessId });
  const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGMQCVgARAwQCgAaTgQRq9PA1wAAAABJRU5ErkJggg==', 'base64');
  const mediaIds: Id<'media'>[] = [];
  for (let i = 0; i < 2; i++) {
    const uploaded = await request.post(`${site.mediaBase}/media/upload?businessId=${businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: png });
    expect(uploaded.status()).toBe(201);
    mediaIds.push((await uploaded.json()).mediaId);
  }
  const [photoGroup] = await client.mutation(api.products.createPhotoDrafts, { businessId, groups: [{ name: 'Photo-first shirt', photoIds: mediaIds }] });
  const prepared = await client.mutation(api.products.save, { businessId, productId: photoGroup.productId, revision: photoGroup.revision, name: 'Photo-first shirt', description: '', photoIds: mediaIds, variants: [{ size: 'M', color: 'Blue' }] });
  const variantId = prepared.variants[0].id;
  const initial = `product_key,variant_key,name,description,size,color,shared_price,online_total,product_id,variant_id\nphoto-first,001,CSV shirt,Imported care,M,Blue,1200,4,${prepared.productId},${variantId}`;
  await applyAll(client, businessId, await previewCsv(client, businessId, initial));
  const reference = { businessId, productId: prepared.productId, variantId };
  const before = await client.query(api.products.get, { businessId, productId: prepared.productId });
  expect(before.photoIds).toEqual(mediaIds);
  expect(before.variants.map(v => v.id)).toEqual([variantId]);
  const history = await client.query(api.stock.history, { ...reference, paginationOpts });
  const update = 'product_key,variant_key,name,description,size,color,shared_price,online_total\nphoto-first,001,CSV shirt,Corrected care,M,Blue,1200,3';
  const stale = await previewCsv(client, businessId, update);
  const regrouped = await client.mutation(api.products.regroupPhotos, { businessId, source: { productId: before.productId, revision: before.revision }, newName: 'Private photo split', photoIds: [mediaIds[1]] });
  await expect(applyAll(client, businessId, stale)).rejects.toThrow(/changed.*Refresh preview/);
  expect(await client.query(api.stock.history, { ...reference, paginationOpts })).toEqual(history);
  expect((await client.query(api.products.get, { businessId, productId: prepared.productId })).photoIds).toEqual([mediaIds[0]]);
  const fresh = await previewCsv(client, businessId, update);
  const batch = await client.query(api.assortmentImports.get, { businessId, importId: fresh });
  expect(batch.rows[0].kind).toBe('match');
  expect(batch.rows[0].current?.photoCount).toBe(1);
  await applyAll(client, businessId, fresh);
  const imported = await client.query(api.products.get, { businessId, productId: prepared.productId });
  expect(imported.photoIds).toEqual([mediaIds[0]]);
  expect(imported.variants.map(v => v.id)).toEqual([variantId]);
  expect((await client.query(api.products.get, { businessId, productId: regrouped.target.productId })).photoIds).toEqual([mediaIds[1]]);
  expect((await client.query(api.stock.get, reference)).availableQuantity).toBe(3);
  const afterHistory = await client.query(api.stock.history, { ...reference, paginationOpts });
  expect(afterHistory.page.map(m => [m.reason, m.allocatedBefore, m.allocatedAfter])).toEqual([['correction', 4, 3], ['opening', 0, 4]]);
  await client.mutation(api.products.applySharedDetails, { businessId, products: [{ productId: imported.productId, revision: imported.revision }], description: 'New shared care' });
  const contentOnly = await previewCsv(client, businessId, 'product_key,variant_key,name,size,color,online_total\nphoto-first,001,CSV shirt,M,Blue,3');
  await applyAll(client, businessId, contentOnly, false);
  const final = await client.query(api.products.get, { businessId, productId: prepared.productId });
  expect(final.description).toBe('New shared care');
  expect(final.photoIds).toEqual([mediaIds[0]]);
  expect(final.variants.map(v => v.id)).toEqual([variantId]);
  expect(await client.query(api.stock.history, { ...reference, paginationOpts })).toEqual(afterHistory);
  const products = (await client.query(api.products.list, { businessId, paginationOpts })).page;
  expect(products).toHaveLength(2);
  expect(products.every(product => !product.isPublished)).toBe(true);
});


test('a 501 product assortment accepts small explicit and keyed reimports without duplicate identities or reset stock', async ({ page }) => {
  test.setTimeout(180_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  for (let start = 0; start < 501; start += 100) {
    const csv = 'product_key,variant_key,name,size,color,online_total\n' + Array.from({ length: Math.min(100, 501 - start) }, (_, i) => `large-${start + i},one,Assortment ${start + i},M,Blue,5`).join('\n');
    expect((await applyAll(client, businessId, await previewCsv(client, businessId, csv))).applied).toBe(Math.min(100, 501 - start));
  }
  const first = (await client.query(api.products.list, { businessId, paginationOpts })).page[0];
  const product = await client.query(api.products.get, { businessId, productId: first.productId });
  const reference = { businessId, productId: product.productId, variantId: product.variants[0].id };
  await client.mutation(api.stock.adjust, { ...reference, reason: 'restock', quantity: 2, note: 'Actual new units', expectedRevision: 1, operationId: crypto.randomUUID() });
  const explicit = `product_key,variant_key,name,size,color,product_id,variant_id\nlarge-500,one,Owner corrected,M,Blue,${product.productId},${product.variants[0].id}`;
  const batch = await previewCsv(client, businessId, explicit);
  expect((await client.query(api.assortmentImports.get, { businessId, importId: batch })).rows[0].kind).toBe('match');
  await applyAll(client, businessId, batch, false);
  const keyed = 'product_key,variant_key,name,size,color\nlarge-500,one,Keyed correction,M,Blue';
  await applyAll(client, businessId, await previewCsv(client, businessId, keyed), false);
  expect(await client.query(api.products.get, { businessId, productId: product.productId })).toMatchObject({ name: 'Keyed correction', variants: product.variants });
  expect(await client.query(api.stock.get, reference)).toMatchObject({ allocatedQuantity: 7, revision: 2 });
  let cursor: string | null = null, count = 0;
  do { const result: { page: unknown[]; isDone: boolean; continueCursor: string } = await client.query(api.products.list, { businessId, paginationOpts: { numItems: 100, cursor } }); count += result.page.length; cursor = result.isDone ? null : result.continueCursor; } while (cursor);
  expect(count).toBe(501);
});
