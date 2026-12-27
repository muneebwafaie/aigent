import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { directClient, ownerAccess, provisionCapabilityBusiness, signIn } from './support';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
async function publishedShirt(page: Page, request: APIRequestContext, client: ConvexHttpClient, businessId: Id<'businesses'>, hostname: string) {
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: false, forms: false } });
  const preview = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Online allocation shop', description: '', contact: '' });
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.publish, { businessId });
  const site = await client.query(api.sites.getDraft, { businessId });
  const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
  const upload = await request.post(`${site.mediaBase}/media/upload?businessId=${businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: png });
  expect(upload.status()).toBe(201);
  const draft = await client.mutation(api.products.save, { businessId, name: 'Allocated linen shirt', description: 'Set aside for website sales.', pricePaise: 120000, photoIds: [(await upload.json()).mediaId], variants: [{ size: 'M', color: 'Blue' }, { size: 'L', color: 'Blue' }] });
  await client.mutation(api.products.review, { businessId, productId: draft.productId });
  await client.mutation(api.products.publish, { businessId, productId: draft.productId, revision: draft.revision });
  return draft;
}

test('owner opens an online allocation on a phone and its private history explains reactive published availability', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>;
  const client = await directClient(page);
  const draft = await publishedShirt(page, request, client, businessId, 'online-stock.localhost');
  const visitor = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const storefront = await visitor.newPage();
    await storefront.goto('http://online-stock.localhost:3000');
    const shirt = storefront.getByRole('article', { name: 'Allocated linen shirt', exact: true });
    await shirt.getByLabel('Size and color', { exact: true }).selectOption({ label: 'M · Blue' });
    await expect(shirt.getByText('Available online: 0', { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/dashboard/${businessId}/products`);
    await page.getByRole('button', { name: 'Update stock: Allocated linen shirt', exact: true }).click();
    const stock = page.getByRole('region', { name: 'Online stock allocation', exact: true });
    await stock.getByLabel('Stock variant', { exact: true }).selectOption(draft.variants[0].id);
    await expect(stock).toContainText('Shop stock is outside Basic');
    await stock.getByLabel('Quantity', { exact: true }).fill('7');
    await stock.getByLabel('Reason note', { exact: true }).fill('Seven blue shirts set aside');
    await stock.getByRole('button', { name: 'Record adjustment', exact: true }).click();
    await expect(stock.getByRole('status')).toContainText('Stock adjustment recorded.');
    await expect(shirt.getByText('Available online: 7', { exact: true })).toBeVisible();
    await expect(stock.getByRole('list', { name: 'Stock movement history', exact: true })).toContainText('Opening allocation');
    await expect(stock).toContainText('Seven blue shirts set aside');
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [reason, quantity, note, available] of [
      ['restock', '4', 'Four newly set aside', 11],
      ['damage', '3', 'Three damaged shirts removed', 8],
      ['correction', '5', 'Counted five total for online', 5],
      ['correction', '0', 'None left for online', 0],
      ['restock', '2', 'Two fresh units', 2],
    ] as const) {
      await stock.getByLabel('Adjustment reason', { exact: true }).selectOption(reason);
      await stock.getByLabel('Quantity', { exact: true }).fill(quantity);
      await stock.getByLabel('Reason note', { exact: true }).fill(note);
      await expect(stock.getByText(`After adjustment: available online ${available}`, { exact: true })).toBeVisible();
      await stock.getByRole('button', { name: 'Record adjustment', exact: true }).click();
      await expect(stock.getByRole('status')).toContainText('Stock adjustment recorded.');
      await expect(shirt.getByText(`Available online: ${available}`, { exact: true })).toBeVisible();
    }
    const history = stock.getByRole('list', { name: 'Stock movement history', exact: true });
    await expect(history.getByRole('listitem')).toHaveCount(6);
    await expect(history.getByRole('listitem').first()).toContainText('Two fresh units');
    await expect(history.getByRole('listitem').nth(1)).toContainText('Allocation 5 → 0');
    await expect(history.getByRole('listitem').nth(3)).toContainText('Allocation 11 → 8');
    expect((await client.query(api.products.get, { businessId, productId: draft.productId })).revision).toBe(draft.revision);
    await page.getByLabel('Description', { exact: true }).fill('Private upcoming description');
    await page.getByRole('button', { name: 'Save product draft', exact: true }).click();
    await expect(page.getByText('Product draft saved. Your published listing has not changed.', { exact: true })).toBeVisible();
    await expect(shirt).toContainText('Set aside for website sales.');
    await expect(shirt.getByText('Available online: 2', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Review saved product', exact: true }).click();
    await page.getByRole('button', { name: 'Publish product', exact: true }).click();
    await expect(shirt).toContainText('Private upcoming description');
    await expect(shirt.getByText('Available online: 2', { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload();
    await page.getByRole('button', { name: 'Update stock: Allocated linen shirt', exact: true }).click();
    await stock.getByLabel('Stock variant', { exact: true }).selectOption(draft.variants[0].id);
    await expect(stock).toContainText('Available online: 2');
    await expect(stock).toContainText('Seven blue shirts set aside');
    await shirt.getByLabel('Size and color', { exact: true }).selectOption({ label: 'L · Blue' });
    await expect(shirt.getByText('Available online: 0', { exact: true })).toBeVisible();
    await expect(storefront.getByText('Seven blue shirts set aside')).toHaveCount(0);
    await expect(shirt.getByRole('button', { name: /buy|order|cart/i })).toHaveCount(0);
  } finally { await visitor.close(); }
});

test('stock APIs enforce actual business/product/variant ownership and never publish private or draft-only quantities', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const contextB = await browser.newContext(), outsiderContext = await browser.newContext();
  let a: Awaited<ReturnType<typeof provisionCapabilityBusiness>> | undefined;
  try {
    const pageB = await contextB.newPage(), outsiderPage = await outsiderContext.newPage();
    const [identityA, identityB] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b'), signIn(outsiderPage, 'outsider')]);
    const b = await provisionCapabilityBusiness(identityB); a = await provisionCapabilityBusiness(identityA);
    const aId = a.businessId as Id<'businesses'>, bId = b.businessId as Id<'businesses'>;
    const [clientA, clientB, outsider] = await Promise.all([directClient(page), directClient(pageB), directClient(outsiderPage)]);
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const draftA = await publishedShirt(page, request, clientA, aId, 'stock-isolation-a.localhost');
    const draftB = await publishedShirt(pageB, request, clientB, bId, 'stock-isolation-b.localhost');
    const refA = { businessId: aId, productId: draftA.productId, variantId: draftA.variants[0].id };
    const refB = { businessId: bId, productId: draftB.productId, variantId: draftB.variants[0].id };
    const opening = { reason: 'opening' as const, quantity: 3, note: 'PRIVATE stock count A', operationId: crypto.randomUUID(), expectedRevision: 0 };
    await clientA.mutation(api.stock.adjust, { ...refA, ...opening });
    await clientB.mutation(api.stock.adjust, { ...refB, ...opening, quantity: 9 });
    const other = await clientA.mutation(api.products.save, { businessId: aId, name: 'PRIVATE unpublished product', description: '', variants: [{ size: 'Secret', color: 'Hidden' }] });
    const privateRef = { businessId: aId, productId: other.productId, variantId: other.variants[0].id };
    await clientA.mutation(api.stock.adjust, { ...privateRef, ...opening, quantity: 42, operationId: crypto.randomUUID() });
    const paginationOpts = { numItems: 20, cursor: null };
    async function denied(client: ConvexHttpClient, reference: typeof refA, pattern: RegExp) {
      await expect(client.query(api.stock.variants, { businessId: reference.businessId, productId: reference.productId, paginationOpts })).rejects.toThrow(pattern);
      await expect(client.query(api.stock.get, reference)).rejects.toThrow(pattern);
      await expect(client.query(api.stock.history, { ...reference, paginationOpts })).rejects.toThrow(pattern);
      await expect(client.mutation(api.stock.adjust, { ...reference, ...opening })).rejects.toThrow(pattern);
    }
    await denied(anonymous, refA, /Sign in again/);
    await denied(outsider, refA, /unavailable/);
    await denied(clientB, refA, /unavailable/);
    await denied(clientA, refB, /unavailable/);
    await denied(clientA, { ...refA, productId: refB.productId }, /product is unavailable/);
    for (const reference of [{ ...refA, variantId: refB.variantId }, { ...refA, variantId: privateRef.variantId }]) {
      await expect(clientA.query(api.stock.get, reference)).rejects.toThrow(/variant is unavailable/);
      await expect(clientA.query(api.stock.history, { ...reference, paginationOpts })).rejects.toThrow(/variant is unavailable/);
      await expect(clientA.mutation(api.stock.adjust, { ...reference, ...opening })).rejects.toThrow(/variant is unavailable/);
    }
    const publicA = () => anonymous.query(api.products.published, { businessId: aId, hostname: 'stock-isolation-a.localhost', paginationOpts });
    const listing = (await publicA()).page;
    expect(listing).toHaveLength(1);
    expect(listing[0].variants).toEqual([
      { id: refA.variantId, size: 'M', color: 'Blue', pricePaise: 120000, availableQuantity: 3 },
      { id: draftA.variants[1].id, size: 'L', color: 'Blue', pricePaise: 120000, availableQuantity: 0 },
    ]);
    expect(JSON.stringify(listing)).not.toMatch(/PRIVATE|allocatedQuantity|committedQuantity|operationId|actorId|movements|note|revision/);
    expect((await anonymous.query(api.products.published, { businessId: bId, hostname: 'stock-isolation-b.localhost', paginationOpts })).page[0].variants[0].availableQuantity).toBe(9);
    for (const [businessId, hostname] of [[aId, 'stock-isolation-b.localhost'], [bId, 'stock-isolation-a.localhost'], [aId, 'no-stock.localhost']] as const) expect((await anonymous.query(api.products.published, { businessId, hostname, paginationOpts })).page).toEqual([]);
    // Removing a draft variant preserves the live snapshot until the owner publishes again.
    const saved = await clientA.mutation(api.products.save, { businessId: aId, productId: draftA.productId, revision: draftA.revision, name: draftA.name, description: draftA.description, pricePaise: draftA.pricePaise, photoIds: draftA.photoIds, variants: draftA.variants.slice(1) });
    expect((await publicA()).page[0].variants[0].availableQuantity).toBe(3);
    await clientA.mutation(api.products.review, { businessId: aId, productId: draftA.productId });
    await clientA.mutation(api.products.publish, { businessId: aId, productId: draftA.productId, revision: saved.revision });
    expect((await publicA()).page[0].variants).toEqual([{ id: draftA.variants[1].id, size: 'L', color: 'Blue', pricePaise: 120000, availableQuantity: 0 }]);
    expect((await clientA.query(api.stock.history, { ...refA, paginationOpts })).page[0].note).toBe('PRIVATE stock count A');
    await expect(clientA.mutation(api.stock.adjust, { ...refA, reason: 'restock', quantity: 2, note: '', operationId: crypto.randomUUID(), expectedRevision: 1 })).rejects.toThrow(/variant has been removed/);
    expect((await clientA.query(api.stock.get, refA)).availableQuantity).toBe(3);
    // Retained histories remain usable from the owner UI even after removal.
    await page.goto(`/dashboard/${aId}/products`);
    await page.getByRole('button', { name: 'Edit Allocated linen shirt', exact: true }).click();
    const stock = page.getByRole('region', { name: 'Online stock allocation', exact: true });
    await stock.getByLabel('Stock variant', { exact: true }).selectOption(refA.variantId);
    await expect(stock).toContainText('PRIVATE stock count A');
    await expect(stock.getByRole('button', { name: 'Record adjustment', exact: true })).toHaveCount(0);
    await clientA.mutation(api.capabilities.save, { businessId: aId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
    expect((await publicA()).page).toHaveLength(1);
    await clientA.mutation(api.sites.publish, { businessId: aId });
    expect((await publicA()).page).toEqual([]);
    await ownerAccess(a, false);
    await denied(clientA, refA, /unavailable/);
    // A successful operation key cannot bypass revoked access, either.
    await expect(clientA.mutation(api.stock.adjust, { ...refA, ...opening })).rejects.toThrow(/unavailable/);
  } finally {
    if (a) await ownerAccess(a, true);
    await contextB.close(); await outsiderContext.close();
  }
});

test('invalid quantities and retried or competing adjustments preserve one explainable balance and chronological ledger', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  const draft = await client.mutation(api.products.save, { businessId, name: 'Stock contention shirt', description: '', variants: [{ size: 'M', color: 'Blue' }, { size: 'L', color: 'Blue' }] });
  const reference = { businessId, productId: draft.productId, variantId: draft.variants[0].id };
  const paginationOpts = { numItems: 20, cursor: null };
  const get = () => client.query(api.stock.get, reference);
  const history = () => client.query(api.stock.history, { ...reference, paginationOpts });
  async function change(reason: 'opening' | 'restock' | 'damage' | 'correction', quantity: number, note = 'Owner count') {
    return client.mutation(api.stock.adjust, { ...reference, reason, quantity, note, operationId: crypto.randomUUID(), expectedRevision: (await get()).revision });
  }
  await expect(change('restock', 1)).rejects.toThrow(/opening allocation/);
  expect((await history()).page).toEqual([]);
  expect(await get()).toMatchObject({ initialized: false, availableQuantity: 0 });
  for (const quantity of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity]) await expect(change('opening', quantity)).rejects.toThrow(/nonnegative safe integer/);
  const zero = await change('opening', 0, 'Zero opening allocation');
  expect(zero).toMatchObject({ initialized: true, availableQuantity: 0, revision: 1 });
  await expect(change('opening', 2)).rejects.toThrow(/opening allocation once/);
  for (const reason of ['restock', 'damage'] as const) await expect(change(reason, 0)).rejects.toThrow(/positive whole numbers/);
  await expect(change('damage', 1)).rejects.toThrow(/nonnegative safe integer/);
  await expect(change('correction', 3, '  ')).rejects.toThrow(/Explain the correction/);
  await expect(change('restock', 2, 'x'.repeat(501))).rejects.toThrow(/note up to 500/);
  expect((await history()).page).toHaveLength(1);
  expect(await get()).toMatchObject({ availableQuantity: 0, revision: 1 });
  await change('correction', Number.MAX_SAFE_INTEGER, 'Largest safe whole allocation');
  await expect(change('restock', 1)).rejects.toThrow(/nonnegative safe integer/);
  await change('correction', 1, 'One unit left');
  // Two independently authenticated sessions submit the same key concurrently.
  const second = await browser.newContext();
  try {
    const secondPage = await second.newPage(); await signIn(secondPage, 'a');
    const secondClient = await directClient(secondPage);
    const operation = { ...reference, reason: 'restock' as const, quantity: 4, note: 'Retry-safe four units', operationId: crypto.randomUUID(), expectedRevision: (await get()).revision };
    const [first, retry] = await Promise.all([client.mutation(api.stock.adjust, operation), secondClient.mutation(api.stock.adjust, operation)]);
    expect(first).toEqual(retry); expect(first.availableQuantity).toBe(5);
    expect((await history()).page).toHaveLength(4);
    await expect(client.mutation(api.stock.adjust, { ...operation, quantity: 8 })).rejects.toThrow(/different adjustment/);
    await expect(client.mutation(api.stock.adjust, { ...operation, variantId: draft.variants[1].id })).rejects.toThrow(/different adjustment/);
    await change('damage', 2, 'Two damaged units');
    expect(await client.mutation(api.stock.adjust, operation)).toEqual(first);
    expect((await get()).availableQuantity).toBe(3);
    expect((await history()).page).toHaveLength(5);
    // Competing valid commands based on the same observed revision cannot both apply.
    const revision = (await get()).revision;
    const competing = await Promise.allSettled([client.mutation(api.stock.adjust, { ...reference, reason: 'damage', quantity: 3, note: 'Count A', expectedRevision: revision, operationId: crypto.randomUUID() }), secondClient.mutation(api.stock.adjust, { ...reference, reason: 'damage', quantity: 3, note: 'Count B', expectedRevision: revision, operationId: crypto.randomUUID() })]);
    expect(competing.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(competing.filter(r => r.status === 'rejected')).toHaveLength(1);
    expect((await get()).availableQuantity).toBe(0);
    expect((await history()).page).toHaveLength(6);
    // A form's observed revision stays fixed while another owner session updates stock.
    await page.goto(`/dashboard/${businessId}/products`);
    await page.getByRole('button', { name: 'Edit Stock contention shirt', exact: true }).click();
    const stock = page.getByRole('region', { name: 'Online stock allocation', exact: true });
    await stock.getByLabel('Stock variant', { exact: true }).selectOption(reference.variantId);
    await stock.getByLabel('Adjustment reason', { exact: true }).selectOption('correction');
    await stock.getByLabel('Quantity', { exact: true }).fill('7');
    await stock.getByLabel('Reason note', { exact: true }).fill('Recount from stale phone');
    await secondClient.mutation(api.stock.adjust, { ...reference, reason: 'restock', quantity: 2, note: 'New units in other session', expectedRevision: (await get()).revision, operationId: crypto.randomUUID() });
    await expect(stock).toContainText('Available online: 2');
    await stock.getByRole('button', { name: 'Record adjustment', exact: true }).click();
    await expect(stock.getByRole('status')).toContainText('Stock changed in another session');
    expect((await get()).availableQuantity).toBe(2);
    await stock.getByRole('button', { name: 'Review current stock', exact: true }).click();
    await expect(stock.getByLabel('Quantity', { exact: true })).toHaveValue('7');
    await stock.getByRole('button', { name: 'Record adjustment', exact: true }).click();
    await expect(stock.getByRole('status')).toContainText('Stock adjustment recorded.');
    expect((await get()).availableQuantity).toBe(7);
    // Zero corrections and subsequent changes remain visible across cursor pages.
    for (let i = 0; i < 15; i++) await change('correction', i, `Reviewed count ${i}`);
    await page.reload();
    await page.getByRole('button', { name: 'Edit Stock contention shirt', exact: true }).click();
    await stock.getByLabel('Stock variant', { exact: true }).selectOption(reference.variantId);
    await expect(stock.getByRole('list', { name: 'Stock movement history', exact: true }).getByRole('listitem')).toHaveCount(20);
    await stock.getByRole('button', { name: 'Older stock movements', exact: true }).click();
    const movements = stock.getByRole('list', { name: 'Stock movement history', exact: true }).getByRole('listitem');
    await expect(movements).toHaveCount(23);
    await expect(movements.first()).toContainText('Reviewed count 14');
    await expect(movements.last()).toContainText('Zero opening allocation');
    expect((await get()).availableQuantity).toBe(14);
    // A second stable variant retains its own explicit zero, with no inherited balance.
    expect(await client.query(api.stock.get, { ...reference, variantId: draft.variants[1].id })).toMatchObject({ initialized: false, availableQuantity: 0 });
  } finally { await second.close(); }
});
