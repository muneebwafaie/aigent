import { test, expect } from '@playwright/test';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess, identities } from './support';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGMQCVgARAwQCgAaTgQRq9PA1wAAAABJRU5ErkJggg==', 'base64');

test('an owner saves and edits an incomplete product draft without making it public', async ({ page }) => {
  const owner = await signIn(page, 'a');
  await page.goto(`/dashboard/${owner.businessId}/products`);
  await page.getByRole('button', { name: 'New product', exact: true }).click();
  await page.getByLabel('Product name', { exact: true }).fill('Linen shirt');
  await page.getByLabel('Description', { exact: true }).fill('Breathable linen, made in Pune.');
  await page.getByLabel('Shared price (INR)', { exact: true }).fill('1299.50');
  await page.getByRole('button', { name: 'Add variant', exact: true }).click();
  await page.getByLabel('Size', { exact: true }).fill('M');
  await page.getByLabel('Color', { exact: true }).fill('Blue');
  await page.getByRole('button', { name: 'Save product draft', exact: true }).click();
  await expect(page.getByText('Product draft saved. Your published listing has not changed.', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Edit Linen shirt', exact: true }).click();
  await expect(page.getByLabel('Description', { exact: true })).toHaveValue('Breathable linen, made in Pune.');
  await expect(page.getByLabel('Shared price (INR)', { exact: true })).toHaveValue('1299.50');
  await expect(page.getByLabel('Size', { exact: true })).toHaveValue('M');
  await page.getByRole('button', { name: 'Review saved product', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Product review', exact: true })).toContainText('Add at least one product photo.');
  await expect(page.getByRole('button', { name: 'Publish product', exact: true })).toBeDisabled();
  await page.getByLabel('Product name', { exact: true }).fill('Linen shirt — summer');
  await page.getByRole('button', { name: 'Save product draft', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Linen shirt — summer', exact: true })).toBeVisible();
});


test('private catalog operations reject foreign products and variants independently of the supplied business', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const contextB = await browser.newContext();
  const outsiderContext = await browser.newContext();
  let restore: (() => Promise<void>) | undefined;
  try {
    const pageB = await contextB.newPage(), outsiderPage = await outsiderContext.newPage();
    const [identityA, identityB] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b'), signIn(outsiderPage, 'outsider')]);
    const [a, b] = await Promise.all([provisionCapabilityBusiness(identityA), provisionCapabilityBusiness(identityB)]);
    const aId = a.businessId as Id<'businesses'>, bId = b.businessId as Id<'businesses'>;
    const [clientA, clientB, outsider] = await Promise.all([directClient(page), directClient(pageB), directClient(outsiderPage)]);
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const fields = { description: 'Private draft description', pricePaise: 129950, variants: [{ size: 'M', color: 'Blue' }] };
    const { productId: productA } = await clientA.mutation(api.products.save, { businessId: aId, name: 'A private linen', ...fields });
    const { productId: productB } = await clientB.mutation(api.products.save, { businessId: bId, name: 'B private linen', ...fields });
    const draftA = await clientA.query(api.products.get, { businessId: aId, productId: productA });
    const draftB = await clientB.query(api.products.get, { businessId: bId, productId: productB });
    async function denied(client: ConvexHttpClient, businessId: Id<'businesses'>, productId: Id<'products'>) {
      await expect(client.query(api.products.list, { businessId, paginationOpts: { numItems: 20, cursor: null } })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.products.get, { businessId, productId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.products.save, { businessId, name: 'Unauthorized creation', ...fields })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.products.save, { businessId, productId, revision: 1, name: 'Unauthorized edit', ...fields })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.products.review, { businessId, productId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.products.publish, { businessId, productId, revision: 1 })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    await denied(clientA, bId, productB); await denied(clientB, aId, productA);
    await denied(anonymous, aId, productA); await denied(outsider, aId, productA);
    for (const [client, businessId, ownProduct, foreignProduct, ownDraft, foreignDraft] of [
      [clientA, aId, productA, productB, draftA, draftB],
      [clientB, bId, productB, productA, draftB, draftA],
    ] as const) {
      await expect(client.query(api.products.get, { businessId, productId: foreignProduct })).rejects.toThrow(/product is unavailable/);
      await expect(client.mutation(api.products.save, { businessId, productId: foreignProduct, revision: 1, name: 'Foreign edit', ...fields })).rejects.toThrow(/product is unavailable/);
      await expect(client.mutation(api.products.review, { businessId, productId: foreignProduct })).rejects.toThrow(/product is unavailable/);
      await expect(client.mutation(api.products.publish, { businessId, productId: foreignProduct, revision: 1 })).rejects.toThrow(/product is unavailable/);
      await expect(client.mutation(api.products.save, { businessId, productId: ownProduct, revision: ownDraft.revision, name: 'Mixed variants', ...fields, variants: foreignDraft.variants })).rejects.toThrow(/variant is unavailable/);
      const { productId: anotherProduct } = await client.mutation(api.products.save, { businessId, name: 'Another own draft', ...fields });
      await expect(client.mutation(api.products.save, { businessId, productId: anotherProduct, revision: 1, name: 'Wrong own product variant', ...fields, variants: ownDraft.variants })).rejects.toThrow(/variant is unavailable/);
    }
    await clientA.mutation(api.products.save, { businessId: aId, productId: productA, revision: 1, name: 'A revised linen', ...fields, variants: draftA.variants });
    await expect(clientA.mutation(api.products.save, { businessId: aId, productId: productA, revision: 1, name: 'Stale edit', ...fields, variants: draftA.variants })).rejects.toThrow(/changed in another session/);
    const persisted = await clientA.query(api.products.get, { businessId: aId, productId: productA });
    expect(persisted.name).toBe('A revised linen');
    expect(persisted.variants[0].id).toBe(draftA.variants[0].id);
    expect((await clientB.query(api.products.get, { businessId: bId, productId: productB })).name).toBe('B private linen');
    await page.goto(`/dashboard/${bId}/products`);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
    await expect(page.getByText('B private linen', { exact: true })).toHaveCount(0);
    await ownerAccess(a, false); restore = () => ownerAccess(a, true);
    await denied(clientA, aId, productA);
  } finally { if (restore) await restore(); await contextB.close(); await outsiderContext.close(); }
});

test('grouped real photos stay private until reviewed publication and mobile visitors choose priced variants', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>;
  const client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: false, forms: false } });
  const review = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: review.revision });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Linen collection', description: 'Everyday clothing', contact: 'Visit our Pune shop.', design: { templateId: 'studio', brandName: '', accentColor: '#163b32', backgroundColor: '#163b32', textColor: '#ffffff', font: 'sans', sections: [] } });
  await client.mutation(api.sites.saveHostname, { businessId, hostname: 'catalog-photos.localhost' });
  await client.mutation(api.sites.publish, { businessId });
  await page.goto(`/dashboard/${businessId}`);
  await expect(page.getByRole('link', { name: 'Manage products', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Manage products', exact: true }).click();
  await expect(page).toHaveURL(`/dashboard/${businessId}/products`);
  await page.getByRole('button', { name: 'New product', exact: true }).click();
  const uploads: string[] = [];
  page.on('response', async response => {
    if (response.url().includes('/media/upload') && response.status() === 201) uploads.push((await response.json()).mediaId);
  });
  await expect(page.getByLabel('Product photo', { exact: true })).toBeVisible();
  for (const name of ['shirt-front.png', 'shirt-detail.png']) {
    await page.getByLabel('Product photo', { exact: true }).setInputFiles({ name, mimeType: 'image/png', buffer: png });
    await expect.poll(() => uploads.length).toBe(name === 'shirt-front.png' ? 1 : 2);
  }
  const photos = page.getByRole('region', { name: 'Product photos', exact: true });
  await expect(photos.getByRole('img')).toHaveCount(2);
  await page.getByRole('button', { name: 'Save product draft', exact: true }).click();
  await expect(page.getByText('Product draft saved. Your published listing has not changed.', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Edit untitled product', exact: true }).click();
  await expect(photos.getByRole('img')).toHaveCount(2);
  await page.getByRole('button', { name: 'Review saved product', exact: true }).click();
  const productReview = page.getByRole('region', { name: 'Product review', exact: true });
  await expect(productReview).toContainText('Enter a shared product price.');
  await expect(productReview).toContainText('Define at least one variant');
  await expect(page.getByRole('button', { name: 'Publish product', exact: true })).toBeDisabled();
  const visitor = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const storefront = await visitor.newPage();
    await storefront.goto('http://catalog-photos.localhost:3000');
    await expect(storefront.getByText('No products published yet.', { exact: true })).toBeVisible();
    const website = await client.query(api.sites.getDraft, { businessId });
    const publicImage = (id: string) => `${website.mediaBase}/media/published?businessId=${businessId}&mediaId=${id}&hostname=catalog-photos.localhost`;
    expect((await request.get(publicImage(uploads[0]))).status()).toBe(404);
    await page.getByLabel('Product name', { exact: true }).fill('Pune linen shirt');
    await page.getByLabel('Description', { exact: true }).fill('Soft linen with coconut buttons.');
    await page.getByLabel('Shared price (INR)', { exact: true }).fill('1299.50');
    for (const [size, color, price] of [['M', 'Blue', ''], ['L', 'Blue', '1499.75'], ['M', 'White', '']]) {
      await page.getByRole('button', { name: 'Add variant', exact: true }).click();
      const variant = page.getByRole('group', { name: `Variant ${size === 'M' && color === 'Blue' ? 1 : size === 'L' ? 2 : 3}`, exact: true });
      await variant.getByLabel('Size', { exact: true }).fill(size);
      await variant.getByLabel('Color', { exact: true }).fill(color);
      if (price) await variant.getByLabel('Price override (INR)', { exact: true }).fill(price);
    }
    await page.getByRole('button', { name: 'Save product draft', exact: true }).click();
    await expect(page.getByText('Product draft saved. Your published listing has not changed.', { exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Edit Pune linen shirt', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Variant 2', exact: true }).getByLabel('Price override (INR)', { exact: true })).toHaveValue('1499.75');
    await page.getByRole('button', { name: 'Review saved product', exact: true }).click();
    await expect(productReview).toContainText('Ready to publish.');
    await page.getByRole('button', { name: 'Publish product', exact: true }).click();
    await expect(page.getByText('Product published.', { exact: true })).toBeVisible();
    const product = storefront.getByRole('article', { name: 'Pune linen shirt', exact: true });
    await expect(product.getByText('Soft linen with coconut buttons.', { exact: true })).toBeVisible();
    await expect(product.getByRole('heading', { name: 'Pune linen shirt', exact: true })).toHaveCSS('color', 'rgb(22, 59, 50)');
    await expect(product.getByLabel('Size and color', { exact: true })).toHaveCSS('color', 'rgb(22, 59, 50)');
    await expect(product.getByRole('img')).toHaveCount(2);
    await expect.poll(() => product.getByRole('img').evaluateAll(images => images.every(image => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
    await product.getByLabel('Size and color', { exact: true }).selectOption({ label: 'L · Blue' });
    await expect(product.getByText('₹1,499.75', { exact: true })).toBeVisible();
    await product.getByLabel('Size and color', { exact: true }).selectOption({ label: 'M · White' });
    await expect(product.getByText('₹1,299.50', { exact: true })).toBeVisible();
    await expect(product.getByText('Available online: 0', { exact: true })).toBeVisible();
    await expect(product.getByRole('button', { name: /buy|order|cart/i })).toHaveCount(0);
    expect(await storefront.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await request.get(publicImage(uploads[0]))).status()).toBe(200);
    await photos.getByRole('button', { name: 'Remove product photo 1', exact: true }).click();
    await page.getByLabel('Description', { exact: true }).fill('PRIVATE next collection');
    await page.getByRole('group', { name: 'Variant 2', exact: true }).getByLabel('Price override (INR)', { exact: true }).fill('1599.25');
    await page.getByRole('button', { name: 'Save product draft', exact: true }).click();
    await expect(page.getByText('Product draft saved. Your published listing has not changed.', { exact: true })).toBeVisible();
    await expect(product.getByText('Soft linen with coconut buttons.', { exact: true })).toBeVisible();
    await expect(product.getByRole('img')).toHaveCount(2);
    await product.getByLabel('Size and color', { exact: true }).selectOption({ label: 'L · Blue' });
    await expect(product.getByText('₹1,499.75', { exact: true })).toBeVisible();
    expect((await request.get(publicImage(uploads[0]))).status()).toBe(200);
    await page.getByRole('button', { name: 'Review saved product', exact: true }).click();
    await page.getByRole('button', { name: 'Publish product', exact: true }).click();
    await expect(page.getByText('Product published.', { exact: true })).toBeVisible();
    await expect(product.getByText('PRIVATE next collection', { exact: true })).toBeVisible();
    await expect(product.getByText('₹1,599.25', { exact: true })).toBeVisible();
    await expect(product.getByRole('img')).toHaveCount(1);
    expect((await request.get(publicImage(uploads[0]))).status()).toBe(404);
    expect((await request.get(publicImage(uploads[1]))).status()).toBe(200);
  } finally { await visitor.close(); }
});

test('catalog publication validates complete reviewed revisions and scopes real media and public reads to each business', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const contextB = await browser.newContext();
  try {
    const pageB = await contextB.newPage();
    const [identityA, identityB] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b')]);
    const [a, b] = await Promise.all([provisionCapabilityBusiness(identityA), provisionCapabilityBusiness(identityB)]);
    const aId = a.businessId as Id<'businesses'>, bId = b.businessId as Id<'businesses'>;
    const [clientA, clientB] = await Promise.all([directClient(page), directClient(pageB)]);
    async function publishSite(client: ConvexHttpClient, businessId: Id<'businesses'>, hostname: string) {
      await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: false, forms: false } });
      const preview = await client.mutation(api.capabilities.preview, { businessId });
      await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
      await client.mutation(api.sites.saveDraft, { businessId, title: 'Published shop', description: '', contact: '' });
      await client.mutation(api.sites.saveHostname, { businessId, hostname });
      await client.mutation(api.sites.publish, { businessId });
      return (await client.query(api.sites.getDraft, { businessId })).mediaBase;
    }
    const baseA = await publishSite(clientA, aId, 'catalog-isolation-a.localhost');
    const baseB = await publishSite(clientB, bId, 'catalog-isolation-b.localhost');
    const tokenA = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
    const tokenB = await pageB.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
    const uploadA = await request.post(`${baseA}/media/upload?businessId=${aId}`, { headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'image/png' }, data: png });
    const uploadB = await request.post(`${baseB}/media/upload?businessId=${bId}`, { headers: { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'image/png' }, data: png });
    expect(uploadA.status()).toBe(201); expect(uploadB.status()).toBe(201);
    const mediaA = (await uploadA.json()).mediaId as Id<'media'>, mediaB = (await uploadB.json()).mediaId as Id<'media'>;
    expect((await request.post(`${baseA}/media/upload?businessId=${aId}`, { headers: { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'image/png' }, data: png })).status()).toBe(403);
    const fields = { name: 'A public shirt', description: 'A published description', pricePaise: 99950, photoIds: [mediaA], variants: [{ size: 'M', color: 'Blue' }, { size: 'L', color: 'White', priceOverridePaise: 119975 }] };
    const draftA = await clientA.mutation(api.products.save, { businessId: aId, ...fields });
    const draftB = await clientB.mutation(api.products.save, { businessId: bId, ...fields, name: 'B public shirt', description: 'B published description', photoIds: [mediaB] });
    await expect(clientA.mutation(api.products.publish, { businessId: aId, productId: draftA.productId, revision: draftA.revision })).rejects.toThrow(/Review the current saved product/);
    await expect(clientA.mutation(api.products.save, { businessId: aId, productId: draftB.productId, revision: draftB.revision, ...fields })).rejects.toThrow(/product is unavailable/);
    await expect(clientA.mutation(api.products.publish, { businessId: aId, productId: draftB.productId, revision: draftB.revision })).rejects.toThrow(/product is unavailable/);
    await expect(clientA.mutation(api.products.save, { businessId: aId, productId: draftA.productId, revision: draftA.revision, ...fields, photoIds: [mediaB] })).rejects.toThrow(/image is unavailable/);
    await expect(clientB.mutation(api.products.save, { businessId: bId, productId: draftB.productId, revision: draftB.revision, ...fields, photoIds: [mediaA] })).rejects.toThrow(/image is unavailable/);
    for (const pricePaise of [0, -1, 10.25, 100_000_001]) await expect(clientA.mutation(api.products.save, { businessId: aId, ...fields, pricePaise })).rejects.toThrow(/positive INR prices/);
    for (const incomplete of [
      { name: '' }, { description: '' }, { pricePaise: undefined }, { photoIds: [] }, { variants: [] },
      { variants: [{ size: '', color: 'Blue' }] },
      { variants: [{ size: 'M', color: 'Blue' }, { size: ' m ', color: 'BLUE' }] },
    ]) {
      const saved = await clientA.mutation(api.products.save, { businessId: aId, ...fields, ...incomplete });
      const checked = await clientA.mutation(api.products.review, { businessId: aId, productId: saved.productId });
      expect(checked.problems.length).toBeGreaterThan(0);
      await expect(clientA.mutation(api.products.publish, { businessId: aId, productId: saved.productId, revision: saved.revision })).rejects.toThrow(/Enter|Add|Define|unique/);
    }
    await clientA.mutation(api.products.review, { businessId: aId, productId: draftA.productId });
    const revisedA = await clientA.mutation(api.products.save, { businessId: aId, productId: draftA.productId, revision: draftA.revision, ...fields, variants: draftA.variants });
    await expect(clientA.mutation(api.products.publish, { businessId: aId, productId: draftA.productId, revision: draftA.revision })).rejects.toThrow(/Review the current saved product/);
    await expect(clientA.mutation(api.products.publish, { businessId: aId, productId: draftA.productId, revision: revisedA.revision })).rejects.toThrow(/Review the current saved product/);
    for (const [client, businessId, draft] of [[clientA, aId, revisedA], [clientB, bId, draftB]] as const) {
      await client.mutation(api.products.review, { businessId, productId: draft.productId });
      await client.mutation(api.products.publish, { businessId, productId: draft.productId, revision: draft.revision });
    }
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const publicA = () => anonymous.query(api.products.published, { businessId: aId, hostname: 'catalog-isolation-a.localhost', paginationOpts: { numItems: 20, cursor: null } });
    const publishedA = await publicA();
    expect(publishedA.page).toEqual([{ productId: draftA.productId, name: 'A public shirt', description: 'A published description', pricePaise: 99950, photoIds: [mediaA], variants: [
      { id: draftA.variants[0].id, size: 'M', color: 'Blue', pricePaise: 99950, availableQuantity: 0 },
      { id: draftA.variants[1].id, size: 'L', color: 'White', pricePaise: 119975, availableQuantity: 0 },
    ] }]);
    expect((await anonymous.query(api.products.published, { businessId: bId, hostname: 'catalog-isolation-b.localhost', paginationOpts: { numItems: 20, cursor: null } })).page[0].name).toBe('B public shirt');
    for (const [businessId, hostname] of [[aId, 'catalog-isolation-b.localhost'], [bId, 'catalog-isolation-a.localhost'], [aId, 'unknown.localhost']] as const) expect((await anonymous.query(api.products.published, { businessId, hostname, paginationOpts: { numItems: 20, cursor: null } })).page).toEqual([]);
    const imageA = `${baseA}/media/published?businessId=${aId}&mediaId=${mediaA}&hostname=catalog-isolation-a.localhost`;
    expect((await request.get(imageA)).status()).toBe(200);
    expect((await request.get(`${baseA}/media/published?businessId=${aId}&mediaId=${mediaB}&hostname=catalog-isolation-a.localhost`)).status()).toBe(404);
    expect((await request.get(`${baseA}/media/private?businessId=${aId}&mediaId=${mediaB}`, { headers: { Authorization: `Bearer ${tokenA}` } })).status()).toBe(403);
    expect((await request.get(`${baseA}/media/private?businessId=${aId}&mediaId=${mediaA}`)).status()).toBe(401);
    await expect(anonymous.mutation(api.products.publish, { businessId: aId, productId: draftA.productId, revision: revisedA.revision })).rejects.toThrow(/Sign in again/);
    await clientA.mutation(api.capabilities.save, { businessId: aId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
    expect((await publicA()).page).toHaveLength(1);
    expect((await request.get(imageA)).status()).toBe(200);
    await clientA.mutation(api.sites.publish, { businessId: aId });
    expect((await publicA()).page).toEqual([]);
    expect((await request.get(imageA)).status()).toBe(404);
    expect((await clientA.query(api.products.get, { businessId: aId, productId: draftA.productId })).isPublished).toBe(true);
  } finally { await contextB.close(); }
});


test('product owner return navigation preserves the catalog destination and rejects unsafe paths', async ({ page }) => {
  const owner = (await identities()).a;
  const destination = `/dashboard/${owner.businessId}/products`;
  await page.goto(destination);
  await expect(page).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(destination)}`);
  await signIn(page, 'a');
  await page.goto(`/sign-in?returnTo=${encodeURIComponent(destination)}`);
  await expect(page).toHaveURL(destination);
  await expect(page.getByRole('button', { name: 'New product', exact: true })).toBeVisible();
  for (const unsafe of [`${destination}/../customers`, `${destination}?next=outside`, `${destination}/extra`, `//example.org${destination}`]) {
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(unsafe)}`);
    await expect(page).toHaveURL('/dashboard');
  }
});
