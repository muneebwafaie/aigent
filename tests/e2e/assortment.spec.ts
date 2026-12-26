import { test, expect } from '@playwright/test';
import { signIn, provisionCapabilityBusiness, directClient, ownerAccess } from './support';
import fixture from '../fixtures/informal-assortment.json';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGMQCVgARAwQCgAaTgQRq9PA1wAAAABJRU5ErkJggg==', 'base64');

test('an owner prepares a multi-product phone-photo assortment and corrects its groups', async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  await page.goto(`/dashboard/${owner.businessId}/products`);
  await expect(page.getByRole('button', { name: 'New product', exact: true })).toBeVisible();
  const setupClient = await directClient(page);
  const businessId = owner.businessId as Id<'businesses'>;
  await setupClient.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: false, forms: false } });
  const capabilities = await setupClient.mutation(api.capabilities.preview, { businessId });
  await setupClient.mutation(api.capabilities.approve, { businessId, revision: capabilities.revision });
  await setupClient.mutation(api.sites.saveDraft, { businessId, title: 'Phone album assortment', description: '', contact: '' });
  await setupClient.mutation(api.sites.saveHostname, { businessId, hostname: 'assortment-photos.localhost' });
  await setupClient.mutation(api.sites.publish, { businessId });
  const website = await setupClient.query(api.sites.getDraft, { businessId });
  const started = performance.now();
  const actions: string[] = [];
  async function act(label: string, action: () => Promise<unknown>) { await action(); actions.push(label); }
  await expect(page.getByLabel('Assortment photos', { exact: true })).toBeVisible();
  await act('choose eight photo files', () => page.getByLabel('Assortment photos', { exact: true }).setInputFiles(fixture.products.flatMap(p => p.photos.map(name => ({ name, mimeType: 'image/png', buffer: png })))));
  await expect(page.getByText('8 photos uploaded. Assign product groups, then save.', { exact: true })).toBeVisible();
  for (const product of fixture.products) for (const name of product.photos) {
    await act(`assign photo group: ${name}`, () => page.getByLabel(`Product group for ${name}`, { exact: true }).fill(name === 'kurta-back.png' ? 'Linen shirt' : product.name));
  }
  await act('save four photo groups', () => page.getByRole('button', { name: 'Save grouped photo drafts', exact: true }).click());
  await expect(page.getByText('4 product drafts saved. Photos stay private until publication.', { exact: true })).toBeVisible();
  await act('reload saved assortment', () => page.reload());
  await expect(page.getByRole('button', { name: 'New product', exact: true })).toBeVisible();
  const client = await directClient(page);
  const drafts = (await client.query(api.products.list, { businessId, paginationOpts: { numItems: 20, cursor: null } })).page;
  expect(drafts.map(p => p.name).sort()).toEqual(['Cotton stole', 'Indigo kurta', 'Linen shirt', 'Unidentified sample']);
  const linen = await client.query(api.products.get, { businessId, productId: drafts.find(p => p.name === 'Linen shirt')!.productId });
  expect(linen.photoIds).toHaveLength(4);
  expect(linen.variants).toEqual([]);
  expect(linen.isPublished).toBe(false);
  const kurta = drafts.find(p => p.name === 'Indigo kurta')!;
  const regroup = page.getByRole('region', { name: 'Photo regrouping', exact: true });
  await act('open shirt photo group', () => regroup.getByLabel('Regroup photos from', { exact: true }).selectOption(linen.productId));
  await act('correction: select misfiled kurta back photo', () => regroup.getByLabel('Select photo 4 to move', { exact: true }).check());
  await act('correction: choose kurta destination', () => regroup.getByLabel('Move photos to', { exact: true }).selectOption(kurta.productId));
  await act('correction: move misfiled photo', () => regroup.getByRole('button', { name: 'Move selected photos', exact: true }).click());
  await expect(regroup.getByText('Photos moved between saved drafts. Published listings have not changed.', { exact: true })).toBeVisible();
  const bulk = page.getByRole('region', { name: 'Bulk product details', exact: true });
  await act('select loaded assortment', () => bulk.getByRole('button', { name: 'Select all loaded drafts', exact: true }).click());
  await act('enable shared description', () => bulk.getByLabel('Apply description', { exact: true }).check());
  await act('enter shared description', () => bulk.getByLabel('Shared description for selected products', { exact: true }).fill('Soft cotton and linen. Gentle wash.'));
  await act('enable shared price', () => bulk.getByLabel('Apply shared price', { exact: true }).check());
  await act('enter shared price', () => bulk.getByLabel('Shared INR price for selected products', { exact: true }).fill('1299.50'));
  await act('apply shared fields across four drafts', () => bulk.getByRole('button', { name: 'Apply selected fields', exact: true }).click());
  await expect(bulk.getByText('4 drafts updated. Unselected fields and published listings are unchanged.', { exact: true })).toBeVisible();
  for (const product of fixture.products.filter(p => p.variants.length)) {
    await act(`open ${product.name} exceptions`, () => page.getByRole('button', { name: `Edit ${product.name}`, exact: true }).click());
    const editor = page.getByRole('region', { name: 'Product editor', exact: true });
    if (product.description) await act('exception: stole care description', () => editor.getByLabel('Description', { exact: true }).fill(product.description!));
    if (product.price) await act('exception: stole shared price', () => editor.getByLabel('Shared price (INR)', { exact: true }).fill(product.price!));
    for (const [index, option] of product.variants.entries()) {
      await act(`add ${product.name} variant`, () => editor.getByRole('button', { name: 'Add variant', exact: true }).click());
      const variant = editor.getByRole('group', { name: `Variant ${index + 1}`, exact: true });
      await act('enter variant size', () => variant.getByLabel('Size', { exact: true }).fill(option.size));
      await act('enter variant color', () => variant.getByLabel('Color', { exact: true }).fill(option.color));
      if ('price' in option && typeof option.price === 'string') {
        const override = option.price;
        await act('exception: L shirt price', () => variant.getByLabel('Price override (INR)', { exact: true }).fill(override));
      }
    }
    await act(`save ${product.name} options and exceptions`, () => editor.getByRole('button', { name: 'Save product draft', exact: true }).click());
    await expect(editor.getByText('Product draft saved. Your published listing has not changed.', { exact: true })).toBeVisible();
  }
  await act('clear bulk selection', () => bulk.getByRole('button', { name: 'Clear selection', exact: true }).click());
  for (const name of ['Linen shirt', 'Indigo kurta']) await act(`select ${name} for description correction`, () => bulk.getByLabel(`Select ${name}`, { exact: true }).check());
  await act('leave all prices untouched', () => bulk.getByLabel('Apply shared price', { exact: true }).uncheck());
  await act('correction: shared care wording', () => bulk.getByLabel('Shared description for selected products', { exact: true }).fill('Collection care: gentle wash.'));
  await act('apply description correction only', () => bulk.getByRole('button', { name: 'Apply selected fields', exact: true }).click());
  await expect(bulk.getByText('2 drafts updated. Unselected fields and published listings are unchanged.', { exact: true })).toBeVisible();
  await act('select assortment for review', () => bulk.getByRole('button', { name: 'Select all loaded drafts', exact: true }).click());
  await act('review saved assortment', () => bulk.getByRole('button', { name: 'Review selected drafts', exact: true }).click());
  const review = bulk.getByRole('region', { name: 'Assortment review', exact: true });
  await expect(review.getByText('Ready to publish.', { exact: true })).toHaveCount(3);
  await expect(review).toContainText('Define at least one variant with a size and color.');
  await act('publish completed drafts', () => bulk.getByRole('button', { name: 'Publish completed drafts', exact: true }).click());
  await expect(bulk.getByText('3 products published; 1 incomplete draft left private.', { exact: true })).toBeVisible();
  const visitor = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const storefront = await visitor.newPage();
    await storefront.goto('http://assortment-photos.localhost:3000');
    const liveShirt = storefront.getByRole('article', { name: 'Linen shirt', exact: true });
    await expect(liveShirt.getByRole('img')).toHaveCount(3);
    await expect(storefront.getByRole('article', { name: 'Indigo kurta', exact: true }).getByRole('img')).toHaveCount(2);
    await expect(storefront.getByRole('article', { name: 'Cotton stole', exact: true })).toContainText('Hand wash separately. Soft cotton stole.');
    await expect(storefront.getByRole('article', { name: 'Cotton stole', exact: true })).toContainText('₹699.50');
    await expect(storefront.getByRole('article', { name: 'Unidentified sample', exact: true })).toHaveCount(0);
    await expect.poll(() => storefront.getByRole('article').getByRole('img').evaluateAll(images => images.every(image => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
    await liveShirt.getByLabel('Size and color', { exact: true }).selectOption({ label: 'L · Blue' });
    await expect(liveShirt.getByText('₹1,499.75', { exact: true })).toBeVisible();
    await expect(liveShirt.getByText('Available online: 0', { exact: true })).toBeVisible();
    const freshClient = await directClient(page);
    const sample = await freshClient.query(api.products.get, { businessId, productId: drafts.find(p => p.name === 'Unidentified sample')!.productId });
    expect(sample.isPublished).toBe(false);
    expect((await request.get(`${website.mediaBase}/media/published?businessId=${businessId}&mediaId=${sample.photoIds[0]}&hostname=assortment-photos.localhost`)).status()).toBe(404);
    await act('reload completed assortment', () => page.reload());
    await act('reopen shirt after publication', () => page.getByRole('button', { name: 'Edit Linen shirt', exact: true }).click());
    await expect(page.getByLabel('Description', { exact: true })).toHaveValue('Collection care: gentle wash.');
    await expect(page.getByLabel('Shared price (INR)', { exact: true })).toHaveValue('1299.50');
    await expect(page.getByRole('group', { name: 'Variant 2', exact: true }).getByLabel('Price override (INR)', { exact: true })).toHaveValue('1499.75');
  } finally { await visitor.close(); }
  const evidence = { source: 'scripted application exercise; not an owner/pilot study', products: 4, photos: 8, variants: 5, publishedProducts: 3, privateIncompleteProducts: 1, correctionActions: actions.filter(label => label.startsWith('correction:')), exceptionActions: actions.filter(label => label.startsWith('exception:')), actions, actionCount: actions.length, elapsedMilliseconds: Math.round(performance.now() - started) };
  console.log('ASSORTMENT_EFFORT', JSON.stringify(evidence));
  await test.info().attach('scripted-assortment-effort', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
});

test('bulk preparation independently checks business, product and media references and current owner access', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const other = await browser.newContext(), outsiderContext = await browser.newContext();
  let restore: (() => Promise<void>) | undefined;
  try {
    const pageB = await other.newPage(), outsiderPage = await outsiderContext.newPage();
    const [identityA, identityB] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b'), signIn(outsiderPage, 'outsider')]);
    const [a, b] = await Promise.all([provisionCapabilityBusiness(identityA), provisionCapabilityBusiness(identityB)]);
    const [clientA, clientB, outsider] = await Promise.all([directClient(page), directClient(pageB), directClient(outsiderPage)]);
    const aId = a.businessId as Id<'businesses'>, bId = b.businessId as Id<'businesses'>;
    async function upload(client: ConvexHttpClient, ownerPage: typeof page, businessId: Id<'businesses'>) {
      const website = await client.query(api.sites.getDraft, { businessId });
      const token = await ownerPage.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
      const response = await request.post(`${website.mediaBase}/media/upload?businessId=${businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: png });
      expect(response.status()).toBe(201);
      return (await response.json()).mediaId as Id<'media'>;
    }
    const [mediaA, mediaB] = await Promise.all([upload(clientA, page, aId), upload(clientB, pageB, bId)]);
    const [refsA, refsB] = await Promise.all([
      clientA.mutation(api.products.createPhotoDrafts, { businessId: aId, groups: [{ name: 'Private A', photoIds: [mediaA] }] }),
      clientB.mutation(api.products.createPhotoDrafts, { businessId: bId, groups: [{ name: 'Private B', photoIds: [mediaB] }] }),
    ]);
    const refA = refsA[0], refB = refsB[0];
    async function denied(client: ConvexHttpClient, businessId: Id<'businesses'>, reference: typeof refA, mediaId: Id<'media'>) {
      const inaccessible = /Sign in again|unavailable to your account/;
      await expect(client.mutation(api.products.createPhotoDrafts, { businessId, groups: [{ name: 'Unauthorized', photoIds: [mediaId] }] })).rejects.toThrow(inaccessible);
      await expect(client.mutation(api.products.applySharedDetails, { businessId, products: [reference], description: 'Unauthorized' })).rejects.toThrow(inaccessible);
      await expect(client.mutation(api.products.regroupPhotos, { businessId, source: reference, newName: 'Unauthorized split', photoIds: [mediaId] })).rejects.toThrow(inaccessible);
      await expect(client.mutation(api.products.reviewMany, { businessId, products: [reference] })).rejects.toThrow(inaccessible);
      await expect(client.mutation(api.products.publishMany, { businessId, products: [reference] })).rejects.toThrow(inaccessible);
    }
    for (const [client, businessId, own, foreign, ownMedia, foreignMedia] of [[clientA, aId, refA, refB, mediaA, mediaB], [clientB, bId, refB, refA, mediaB, mediaA]] as const) {
      await expect(client.mutation(api.products.createPhotoDrafts, { businessId, groups: [{ name: 'Valid first group', photoIds: [ownMedia] }, { name: 'Foreign file', photoIds: [foreignMedia] }] })).rejects.toThrow(/image is unavailable/);
      await expect(client.mutation(api.products.applySharedDetails, { businessId, products: [own, foreign], description: 'Must roll back' })).rejects.toThrow(/product is unavailable/);
      await expect(client.mutation(api.products.reviewMany, { businessId, products: [own, foreign] })).rejects.toThrow(/product is unavailable/);
      await expect(client.mutation(api.products.publishMany, { businessId, products: [own, foreign] })).rejects.toThrow(/product is unavailable/);
      await expect(client.mutation(api.products.regroupPhotos, { businessId, source: foreign, target: own, photoIds: [foreignMedia] })).rejects.toThrow(/product is unavailable/);
      await expect(client.mutation(api.products.regroupPhotos, { businessId, source: own, target: foreign, photoIds: [ownMedia] })).rejects.toThrow(/product is unavailable/);
      await expect(client.mutation(api.products.regroupPhotos, { businessId, source: own, newName: 'Foreign media', photoIds: [foreignMedia] })).rejects.toThrow(/image is unavailable/);
      const saved = await client.query(api.products.get, { businessId, productId: own.productId });
      expect(saved.revision).toBe(1); expect(saved.description).toBe(''); expect(saved.photoIds).toEqual([ownMedia]);
      expect((await client.query(api.products.list, { businessId, paginationOpts: { numItems: 20, cursor: null } })).page).toHaveLength(1);
      for (const pricePaise of [0, -100, 10.25, 100_000_001]) await expect(client.mutation(api.products.applySharedDetails, { businessId, products: [own], pricePaise })).rejects.toThrow(/positive INR prices/);
      await expect(client.mutation(api.products.applySharedDetails, { businessId, products: [own, own], description: 'Duplicated target' })).rejects.toThrow(/distinct product drafts/);
      await expect(client.mutation(api.products.regroupPhotos, { businessId, source: own, target: own, photoIds: [ownMedia] })).rejects.toThrow(/different product group/);
      await expect(client.mutation(api.products.publishMany, { businessId, products: [own] })).rejects.toThrow(/Review the current saved assortment/);
    }
    await denied(clientA, bId, refB, mediaB); await denied(clientB, aId, refA, mediaA);
    await denied(new ConvexHttpClient(process.env.CONVEX_E2E_URL!), aId, refA, mediaA);
    await denied(outsider, aId, refA, mediaA);
    await ownerAccess(a, false); restore = () => ownerAccess(a, true);
    await denied(clientA, aId, refA, mediaA);
  } finally { if (restore) await restore(); await other.close(); await outsiderContext.close(); }
});

test('concurrent bulk edits reject stale selections atomically and regrouping preserves publication snapshots and variant identities', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const concurrent = await browser.newContext();
  try {
    const secondPage = await concurrent.newPage();
    const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
    await signIn(secondPage, 'a');
    const businessId = owner.businessId as Id<'businesses'>;
    const client = await directClient(page), otherClient = await directClient(secondPage);
    await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: false, forms: false } });
    const capabilityReview = await client.mutation(api.capabilities.preview, { businessId });
    await client.mutation(api.capabilities.approve, { businessId, revision: capabilityReview.revision });
    await client.mutation(api.sites.saveDraft, { businessId, title: 'Concurrent assortment', description: '', contact: '' });
    await client.mutation(api.sites.saveHostname, { businessId, hostname: 'assortment-concurrent.localhost' });
    await client.mutation(api.sites.publish, { businessId });
    const website = await client.query(api.sites.getDraft, { businessId });
    const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
    const photos: Id<'media'>[] = [];
    for (let i = 0; i < 3; i++) {
      const uploaded = await request.post(`${website.mediaBase}/media/upload?businessId=${businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: png });
      expect(uploaded.status()).toBe(201); photos.push((await uploaded.json()).mediaId);
    }
    const first = await client.mutation(api.products.save, { businessId, name: 'First listing', description: 'First published description', pricePaise: 129950, photoIds: photos.slice(0, 2), variants: [{ size: 'M', color: 'Blue' }, { size: 'L', color: 'Blue', priceOverridePaise: 149975 }] });
    const second = await client.mutation(api.products.save, { businessId, name: 'Second listing', description: 'Second published description', pricePaise: 69950, photoIds: [photos[2]], variants: [{ size: 'One size', color: 'Ochre' }] });
    const stockReference = { businessId, productId: first.productId, variantId: first.variants[0].id };
    expect(await client.query(api.stock.get, stockReference)).toEqual({ allocatedQuantity: 0, committedQuantity: 0, availableQuantity: 0, revision: 0, initialized: false, active: true });
    const stockHistoryArgs = { ...stockReference, paginationOpts: { numItems: 20, cursor: null } };
    expect((await client.query(api.stock.history, stockHistoryArgs)).page).toEqual([]);
    // Only an explicit owner stock operation creates this allocation. All subsequent
    // grouping, shared edits, review and publication must preserve it and its ledger.
    await client.mutation(api.stock.adjust, { ...stockReference, reason: 'opening', quantity: 7, note: 'Seven units explicitly set aside', operationId: 'assortment-preserve-opening', expectedRevision: 0 });
    const allocatedBefore = await client.query(api.stock.get, stockReference);
    const historyBefore = (await client.query(api.stock.history, stockHistoryArgs)).page;
    const ref = (p: { productId: Id<'products'>; revision: number }) => ({ productId: p.productId, revision: p.revision });
    const get = (productId: Id<'products'>) => client.query(api.products.get, { businessId, productId });
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const published = async () => (await anonymous.query(api.products.published, { businessId, hostname: 'assortment-concurrent.localhost', paginationOpts: { numItems: 20, cursor: null } })).page;
    const image = (mediaId: Id<'media'>) => `${website.mediaBase}/media/published?businessId=${businessId}&mediaId=${mediaId}&hostname=assortment-concurrent.localhost`;
    await client.mutation(api.products.reviewMany, { businessId, products: [ref(first), ref(second)] });
    expect(await client.mutation(api.products.publishMany, { businessId, products: [ref(first), ref(second)] })).toEqual({ published: 2, incomplete: 0 });
    await otherClient.mutation(api.products.applySharedDetails, { businessId, products: [ref(second)], description: 'Concurrent correction' });
    await expect(client.mutation(api.products.applySharedDetails, { businessId, products: [ref(first), ref(second)], pricePaise: 99900 })).rejects.toThrow(/changed in another session/);
    expect((await get(first.productId)).pricePaise).toBe(129950);
    expect((await get(first.productId)).revision).toBe(1);
    const reviewed = await client.mutation(api.products.reviewMany, { businessId, products: [ref(first), ref(await get(second.productId))] });
    await otherClient.mutation(api.products.applySharedDetails, { businessId, products: [ref(first)], description: 'New first draft' });
    await expect(client.mutation(api.products.publishMany, { businessId, products: reviewed.map(ref) })).rejects.toThrow(/changed in another session/);
    expect((await published()).find(p => p.productId === second.productId)?.description).toBe('Second published description');
    const currentFirst = await get(first.productId), currentSecond = await get(second.productId);
    const moved = await client.mutation(api.products.regroupPhotos, { businessId, source: ref(currentFirst), target: ref(currentSecond), photoIds: [photos[0]] });
    expect(moved.source.variants).toEqual(first.variants); expect(moved.target.variants).toEqual(second.variants);
    expect(moved.source.pricePaise).toBe(129950); expect(moved.target.pricePaise).toBe(69950);
    expect((await published()).find(p => p.productId === first.productId)?.photoIds).toEqual(photos.slice(0, 2));
    expect((await published()).find(p => p.productId === second.productId)?.photoIds).toEqual([photos[2]]);
    expect((await request.get(image(photos[0]))).status()).toBe(200);
    await expect(client.mutation(api.products.regroupPhotos, { businessId, source: ref(moved.source), target: ref(moved.target), photoIds: [photos[0]] })).rejects.toThrow(/currently in the source/);
    await client.mutation(api.products.reviewMany, { businessId, products: [ref(moved.source), ref(moved.target)] });
    await client.mutation(api.products.applySharedDetails, { businessId, products: [ref(moved.source)], pricePaise: 119950 });
    const invalidated = await get(first.productId);
    await expect(client.mutation(api.products.publishMany, { businessId, products: [ref(invalidated), ref(moved.target)] })).rejects.toThrow(/Review the current saved assortment/);
    const ready = [ref(invalidated), ref(moved.target)];
    await client.mutation(api.products.reviewMany, { businessId, products: ready });
    await client.mutation(api.products.publishMany, { businessId, products: ready });
    const liveFirst = (await published()).find(p => p.productId === first.productId)!;
    expect(liveFirst.photoIds).toEqual([photos[1]]);
    expect(liveFirst.description).toBe('New first draft');
    expect(liveFirst.variants[0].id).toBe(first.variants[0].id);
    expect(liveFirst.variants[0].pricePaise).toBe(119950);
    expect(liveFirst.variants[0].availableQuantity).toBe(7);
    expect(liveFirst.variants[1].pricePaise).toBe(149975);
    expect((await published()).find(p => p.productId === second.productId)?.photoIds).toEqual([photos[2], photos[0]]);
    expect((await request.get(image(photos[0]))).status()).toBe(200);
    const split = await client.mutation(api.products.regroupPhotos, { businessId, source: ref(await get(second.productId)), newName: 'Unidentified photo', photoIds: [photos[0]] });
    expect(split.target.variants).toEqual([]); expect(split.target.pricePaise).toBeUndefined();
    expect((await request.get(image(photos[0]))).status()).toBe(200);
    const partial = [ref(split.source), ref(split.target)];
    const checked = await client.mutation(api.products.reviewMany, { businessId, products: partial });
    expect(checked.find(p => p.productId === split.target.productId)?.problems.length).toBeGreaterThan(0);
    expect(await client.mutation(api.products.publishMany, { businessId, products: partial })).toEqual({ published: 1, incomplete: 1 });
    expect((await published()).map(p => p.name).sort()).toEqual(['First listing', 'Second listing']);
    expect((await request.get(image(photos[0]))).status()).toBe(404);
    expect((await request.get(`${website.mediaBase}/media/private?businessId=${businessId}&mediaId=${photos[0]}`, { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(200);
    expect((await get(split.target.productId)).photoIds).toEqual([photos[0]]);
    // Explicitly clearing one shared field never erases neighboring draft data.
    const clear = await client.mutation(api.products.applySharedDetails, { businessId, products: [ref(await get(first.productId))], pricePaise: null });
    const cleared = await get(first.productId);
    expect(cleared.pricePaise).toBeUndefined(); expect(cleared.description).toBe('New first draft'); expect(cleared.variants).toEqual(first.variants); expect(cleared.photoIds).toEqual([photos[1]]);
    const clearedReview = await client.mutation(api.products.reviewMany, { businessId, products: clear });
    expect(clearedReview[0].problems).toContain('Enter a shared product price.');
    expect(await client.mutation(api.products.publishMany, { businessId, products: clear })).toEqual({ published: 0, incomplete: 1 });
    expect((await published()).find(p => p.productId === first.productId)?.pricePaise).toBe(119950);
    expect(await client.query(api.stock.get, stockReference)).toEqual(allocatedBefore);
    expect((await client.query(api.stock.history, stockHistoryArgs)).page).toEqual(historyBefore);
  } finally { await concurrent.close(); }
});
