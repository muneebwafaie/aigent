import { containsText, count, text, visible, privateHref } from './private-assertions';
import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
test.afterEach(async () => { for (const owner of fixtures.splice(0)) await ownerAccess(owner, false); });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
async function prepare(page: Page, request: APIRequestContext, hostname: string, role: 'a' | 'b' = 'a') {
  const owner = await provisionCapabilityBusiness(await signIn(page, role)); fixtures.push(owner);
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: false, forms: false } });
  const review = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: review.revision });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Pickup linen shop', description: '', contact: 'Arbitrary contact 1234567890' });
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.publish, { businessId });
  const site = await client.query(api.sites.getDraft, { businessId });
  const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
  const upload = await request.post(`${site.mediaBase}/media/upload?businessId=${businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: png });
  expect(upload.status()).toBe(201);
  const product = await client.mutation(api.products.save, { businessId, name: 'Pickup linen', description: 'Published linen details', pricePaise: 120050, photoIds: [(await upload.json()).mediaId], variants: [{ size: 'M', color: 'Blue' }, { size: 'L', color: 'Red', priceOverridePaise: 150025 }] });
  await client.mutation(api.products.review, { businessId, productId: product.productId });
  await client.mutation(api.products.publish, { businessId, productId: product.productId, revision: product.revision });
  for (const variant of product.variants) await client.mutation(api.stock.adjust, { businessId, productId: product.productId, variantId: variant.id, reason: 'opening', quantity: 5, note: 'Original five', operationId: crypto.randomUUID(), expectedRevision: 0 });
  return { owner, businessId, client, product, hostname };
}
async function openPrivate(page: Page, href: string) { try { await page.goto(href); } catch { throw new Error('Could not open private order view.'); } }
async function reloadPrivate(page: Page) { try { await page.reload(); } catch { throw new Error('Could not reload private order view.'); } }

test('mobile phone-only pickup is saved before optional WhatsApp navigation and reloads through its private link without reserving stock', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'pickup-first.localhost');
  await page.goto(`/dashboard/${shop.businessId}`);
  const settings = page.getByRole('region', { name: 'Pickup request settings', exact: true });
  await visible(settings);
  await settings.getByLabel('Retailer WhatsApp number').fill('+919876543210');
  await settings.getByLabel('Pickup instructions').fill('Collect at the front counter after we confirm.');
  await settings.getByRole('button', { name: 'Save pickup settings' }).click();
  await containsText(settings.getByRole('status'), 'Pickup settings saved.');
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitors.newPage();
    await visitor.goto(`http://${shop.hostname}:3000`);
    const product = visitor.getByRole('article', { name: 'Pickup linen', exact: true });
    await product.getByLabel('Size and color').selectOption({ label: 'M · Blue' });
    await product.getByLabel('Quantity', { exact: true }).fill('3');
    await product.getByRole('button', { name: 'Add to cart' }).click();
    await product.getByLabel('Size and color').selectOption({ label: 'L · Red' });
    await product.getByLabel('Quantity', { exact: true }).fill('1');
    await product.getByRole('button', { name: 'Add to cart' }).click();
    const cart = visitor.getByRole('region', { name: 'Pickup cart', exact: true });
    await cart.getByLabel('Quantity for Pickup linen M Blue', { exact: true }).fill('2');
    await cart.getByRole('button', { name: 'Remove Pickup linen L Red', exact: true }).click();
    await containsText(cart, '₹2,401.00');
    await product.getByRole('button', { name: 'Add to cart' }).click();
    await containsText(cart, '₹3,901.25');
    await cart.getByLabel('Your name').fill('Priya phone shopper');
    await cart.getByLabel('Phone number').fill('9876543210');
    await cart.getByLabel('Preferred pickup arrangement').fill('Tomorrow afternoon, please confirm by phone.');
    await count(cart.getByLabel('Email'), 0);
    await count(visitor.getByRole('link', { name: 'Continue to WhatsApp' }), 0);
    await cart.getByRole('button', { name: 'Save pickup request', exact: true }).click();
    await visible(visitor.getByRole('heading', { name: 'Pickup request saved', exact: true }));
    await visible(visitor.getByText('No stock is reserved. Wait for the retailer to accept and confirm pickup.', { exact: true }));
    // The handoff is deliberately never sent. The owner's persisted record already exists.
    const records = page.getByRole('region', { name: 'Order requests', exact: true });
    await visible(records.getByText('Priya phone shopper', { exact: true }));
    await containsText(records, '₹3,901.25');
    await containsText(records, 'Source: website');
    await containsText(records, 'Acceptance: requested');
    await containsText(records, 'Fulfillment: unfulfilled');
    await containsText(records, 'Payment: unpaid');
    const handoff = await privateHref(visitor.getByRole('link', { name: 'Continue to WhatsApp', exact: true }));
    const destination = new URL(handoff!);
    expect(destination.origin + destination.pathname).toBe('https://wa.me/919876543210');
    expect(destination.searchParams.get('text')).toContain('₹3,901.25');
    expect(destination.searchParams.get('text')).not.toContain('token');
    await visitors.route('https://wa.me/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: 'Prepared handoff intercepted. No message sent.' }));
    const popupReady = visitor.waitForEvent('popup');
    await visitor.getByRole('link', { name: 'Continue to WhatsApp', exact: true }).click();
    const popup = await popupReady;
    await visible(popup.getByText('Prepared handoff intercepted. No message sent.', { exact: true }));
    await popup.close();
    const href = await privateHref(visitor.getByRole('link', { name: 'Save your private order link', exact: true }));
    expect(Boolean(href?.startsWith('/order#'))).toBe(true);
    await visitor.reload();
    await visible(visitor.getByRole('heading', { name: 'Pickup request saved', exact: true }));
    const requestUrls: string[] = []; visitor.on('request', r => requestUrls.push(r.url()));
    await openPrivate(visitor, new URL(href!, visitor.url()).href);
    await visible(visitor.getByRole('heading', { name: 'Your pickup request' }));
    await reloadPrivate(visitor);
    await visible(visitor.getByText('9876543210', { exact: true }));
    await text(visitor.getByLabel('Order total', { exact: true }), '₹3,901.25');
    expect(requestUrls.some(url => url.includes('token=') || url.includes('#'))).toBe(false);
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const variant of shop.product.variants) {
      const ref = { businessId: shop.businessId, productId: shop.product.productId, variantId: variant.id };
      const stock = await shop.client.query(api.stock.get, ref);
      expect(stock).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5, revision: 1 });
      expect((await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } })).page).toHaveLength(1);
    }
  } finally { await visitors.close(); }
  await page.goto(`/dashboard/${shop.businessId}/analytics`);
  await text(page.getByLabel('Saved order requests', { exact: true }), '1');
});

test('saved snapshots and retry identity survive publication changes; private links are scoped, revocable and owner-reissued', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'pickup-private.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Original pickup desk' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const token = await anonymous.action(api.orderLinks.prepare, {});
  const args = { businessId: shop.businessId, hostname: shop.hostname, token, items: [{ productId: shop.product.productId, variantId: shop.product.variants[0].id, quantity: 2, expectedUnitPricePaise: 120050 }], shopperName: 'Saved original', phone: '9876543210', pickupArrangement: 'Friday afternoon' };
  const [one, two] = await Promise.all([anonymous.action(api.orderLinks.submit, args), anonymous.action(api.orderLinks.submit, args)]);
  expect(one.orderId).toBe(two.orderId);
  const access = { businessId: shop.businessId, orderId: one.orderId, token };
  const saved = await anonymous.query(api.orders.privateView, access);
  expect(saved?.totalPaise).toBe(240100);
  expect(saved?.businessName).toBe('Pickup linen shop');
  expect(saved?.pickup).toEqual({ method: 'pickup', instructions: 'Original pickup desk', arrangement: 'Friday afternoon' });
  expect(saved?.items[0]).toMatchObject({ name: 'Pickup linen', size: 'M', color: 'Blue', quantity: 2, unitPricePaise: 120050, lineTotalPaise: 240100 });
  expect(JSON.stringify(saved)).not.toMatch(/token|submissionHash|submissionSignature|provisioning|membership|draft/);
  const another = await anonymous.action(api.orderLinks.submit, { ...args, token: await anonymous.action(api.orderLinks.prepare, {}), shopperName: 'Other private shopper', items: args.items.map(i => ({ ...i, quantity: 5 })) });
  expect(await anonymous.query(api.orders.privateView, { ...access, orderId: another.orderId })).toBeNull();
  for (const invalid of [{ ...access, token: '' }, { ...access, token: '0'.repeat(64) }, { ...access, orderId: saved!.reference }, { ...access, businessId: 'invalid' }]) expect(await anonymous.query(api.orders.privateView, invalid)).toBeNull();
  await expect(anonymous.action(api.orderLinks.submit, { ...args, shopperName: 'Changed retry' }).then(() => true)).rejects.toThrow(/already saved with different/);
  const changed = await shop.client.mutation(api.products.save, { businessId: shop.businessId, productId: shop.product.productId, revision: shop.product.revision, name: 'New catalog name', description: 'Changed details', pricePaise: 999900, photoIds: shop.product.photoIds, variants: shop.product.variants.map(v => ({ id: v.id, size: 'Changed ' + v.size, color: v.color })) });
  await shop.client.mutation(api.products.review, { businessId: shop.businessId, productId: changed.productId });
  await shop.client.mutation(api.products.publish, { businessId: shop.businessId, productId: changed.productId, revision: changed.revision });
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919999999999', pickupInstructions: 'New pickup location' });
  expect(await anonymous.query(api.orders.privateView, access)).toEqual(saved);
  expect((await anonymous.action(api.orderLinks.submit, args)).orderId).toBe(one.orderId);
  await expect(anonymous.action(api.orderLinks.submit, { ...args, token: await anonymous.action(api.orderLinks.prepare, {}) }).then(() => true)).rejects.toThrow(/price changed/);
  const paginationOpts = { numItems: 20, cursor: null };
  expect((await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts })).page).toHaveLength(2);
  // Existing private commitments remain viewable when new website commerce is withdrawn.
  await shop.client.mutation(api.capabilities.save, { businessId: shop.businessId, capabilities: { commerce: false, appointments: false, forms: false } });
  const preview = await shop.client.mutation(api.capabilities.preview, { businessId: shop.businessId });
  await shop.client.mutation(api.capabilities.approve, { businessId: shop.businessId, revision: preview.revision });
  await shop.client.mutation(api.sites.publish, { businessId: shop.businessId });
  expect(await anonymous.query(api.orders.privateView, access)).toEqual(saved);
  expect(await anonymous.query(api.orders.storefrontSettings, { businessId: shop.businessId, hostname: shop.hostname })).toBeNull();
  expect((await anonymous.action(api.orderLinks.submit, args)).orderId).toBe(one.orderId);
  await expect(anonymous.action(api.orderLinks.submit, { ...args, items: args.items.map(i => ({ ...i, expectedUnitPricePaise: 999900 })), token: await anonymous.action(api.orderLinks.prepare, {}) }).then(() => true)).rejects.toThrow(/not available through this website/);
  await page.goto(`/dashboard/${shop.businessId}`);
  const record = page.getByRole('article', { name: 'Order for Saved original', exact: true });
  await containsText(record, 'Original pickup desk');
  await containsText(record, 'Pickup linen');
  const visitorContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitorContext.newPage();
    const href = `http://${shop.hostname}:3000/order#${new URLSearchParams(access)}`;
    await openPrivate(visitor, href);
    await visible(visitor.getByText('Saved original', { exact: true }));
    await record.getByRole('button', { name: 'Revoke private link' }).click();
    await visible(visitor.getByRole('heading', { name: 'Order link unavailable' }));
    await count(visitor.getByText('9876543210', { exact: true }), 0);
    expect(await anonymous.query(api.orders.privateView, access)).toBeNull();
    await expect(anonymous.action(api.orderLinks.submit, args).then(() => true)).rejects.toThrow(/replacement private link/);
    await record.getByRole('button', { name: 'Reissue private link' }).click();
    const replacement = await privateHref(record.getByRole('link', { name: 'Replacement private order link' }));
    await openPrivate(visitor, new URL(replacement!, 'http://localhost:3000').href);
    await visible(visitor.getByText('Saved original', { exact: true }));
    await reloadPrivate(visitor);
    await text(visitor.getByLabel('Order total', { exact: true }), '₹2,401.00');
    await record.getByRole('button', { name: 'Reissue private link' }).click();
    await visible(visitor.getByRole('heading', { name: 'Order link unavailable' }));
    const secondReplacement = await privateHref(record.getByRole('link', { name: 'Replacement private order link' }));
    expect(Boolean(secondReplacement && secondReplacement !== replacement)).toBe(true);
    await openPrivate(visitor, new URL(secondReplacement!, 'http://localhost:3000').href);
    await visible(visitor.getByText('Saved original', { exact: true }));
    expect(await anonymous.query(api.orders.privateView, access)).toBeNull();
    await page.reload();
    await count(page.getByRole('link', { name: 'Replacement private order link' }), 0);
    await containsText(record, 'Private viewing link active.');
    // Do not leak private details for an ID/reference-only browser link.
    await openPrivate(visitor, `http://localhost:3000/order#${new URLSearchParams({ businessId: shop.businessId, orderId: one.orderId })}`);
    await visible(visitor.getByRole('heading', { name: 'Order link unavailable' }));
  } finally { await visitorContext.close(); }
  await page.goto(`/dashboard/${shop.businessId}/analytics`);
  await text(page.getByLabel('Saved order requests', { exact: true }), '2');
});

test('order APIs independently enforce active owner access and actual variant references, and reject unpublished or wrong-host requests atomically', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const others = await browser.newContext(), outsiderContext = await browser.newContext();
  try {
    const pageB = await others.newPage(), outsiderPage = await outsiderContext.newPage();
    const a = await prepare(page, request, 'pickup-isolation-a.localhost'), b = await prepare(pageB, request, 'pickup-isolation-b.localhost', 'b');
    await signIn(outsiderPage, 'outsider');
    const outsider = await directClient(outsiderPage), anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const settings = { whatsappPhone: '+919876543210', pickupInstructions: 'Counter pickup' }, paginationOpts = { numItems: 20, cursor: null };
    expect(await anonymous.query(api.orders.storefrontSettings, { businessId: a.businessId, hostname: a.hostname })).toBeNull();
    await expect(anonymous.action(api.orderLinks.submit, { businessId: a.businessId, hostname: a.hostname, token: await anonymous.action(api.orderLinks.prepare, {}), items: [{ productId: a.product.productId, variantId: a.product.variants[0].id, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName: 'No inferred contact destination', phone: '9876543210', pickupArrangement: 'Saturday' }).then(() => true)).rejects.toThrow(/not available through this website/);
    await expect(a.client.mutation(api.orders.saveSettings, { businessId: a.businessId, ...settings, whatsappPhone: 'Call 9876543210' }).then(() => true)).rejects.toThrow(/international WhatsApp/);
    await a.client.mutation(api.orders.saveSettings, { businessId: a.businessId, ...settings });
    await b.client.mutation(api.orders.saveSettings, { businessId: b.businessId, ...settings });
    const token = await anonymous.action(api.orderLinks.prepare, {});
    const args = { businessId: a.businessId, hostname: a.hostname, token, items: [{ productId: a.product.productId, variantId: a.product.variants[0].id, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName: 'Isolated order', phone: '9876543210', pickupArrangement: 'Saturday morning' };
    const order = await anonymous.action(api.orderLinks.submit, args);
    for (const [client, businessId] of [[anonymous, a.businessId], [outsider, a.businessId], [b.client, a.businessId], [a.client, b.businessId]] as const) {
      await expect(client.query(api.orders.getSettings, { businessId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.query(api.orders.ownerList, { businessId, paginationOpts }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.mutation(api.orders.saveSettings, { businessId, ...settings }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.mutation(api.orders.revokeLink, { businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.action(api.orderLinks.reissue, { businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
    }
    await expect(b.client.mutation(api.orders.revokeLink, { businessId: b.businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Order unavailable/);
    await expect(b.client.action(api.orderLinks.reissue, { businessId: b.businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Order unavailable/);
    expect(await anonymous.query(api.orders.privateView, { businessId: b.businessId, orderId: order.orderId, token })).toBeNull();
    const hidden = await a.client.mutation(api.products.save, { businessId: a.businessId, name: 'Hidden draft', description: '', variants: [{ size: 'Secret', color: 'Hidden' }] });
    const rejected = [
      { ...args, hostname: b.hostname }, { ...args, hostname: 'unknown.localhost' },
      { ...args, items: [{ ...args.items[0], productId: b.product.productId }] },
      { ...args, items: [{ ...args.items[0], variantId: b.product.variants[0].id }] },
      { ...args, items: [args.items[0], { ...args.items[0], productId: b.product.productId, variantId: b.product.variants[1].id }] },
      { ...args, items: [{ ...args.items[0], variantId: hidden.variants[0].id }] },
      { ...args, items: [{ ...args.items[0], productId: hidden.productId, variantId: hidden.variants[0].id }] },
      { ...args, items: [{ ...args.items[0], quantity: 6 }] }, { ...args, items: [{ ...args.items[0], quantity: 0 }] },
      { ...args, items: [{ ...args.items[0], quantity: 1.5 }] }, { ...args, items: [{ ...args.items[0], expectedUnitPricePaise: 1 }] },
      { ...args, items: [args.items[0], args.items[0]] }, { ...args, items: [] }, { ...args, phone: '' },
    ];
    for (const bad of rejected) {
      const newToken = await anonymous.action(api.orderLinks.prepare, {});
      await expect(anonymous.action(api.orderLinks.submit, { ...bad, token: newToken }).then(() => true)).rejects.toThrow();
    }
    expect((await a.client.query(api.orders.ownerList, { businessId: a.businessId, paginationOpts })).page).toHaveLength(1);
    const stock = await a.client.query(api.stock.get, { businessId: a.businessId, productId: a.product.productId, variantId: a.product.variants[0].id });
    expect(stock).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5, revision: 1 });
    await ownerAccess(a.owner, false);
    for (const operation of [() => a.client.query(api.orders.ownerList, { businessId: a.businessId, paginationOpts }), () => a.client.query(api.orders.getSettings, { businessId: a.businessId }), () => a.client.mutation(api.orders.saveSettings, { businessId: a.businessId, ...settings }), () => a.client.mutation(api.orders.revokeLink, { businessId: a.businessId, orderId: order.orderId }), () => a.client.action(api.orderLinks.reissue, { businessId: a.businessId, orderId: order.orderId }).then(() => true)]) await expect(operation().then(() => true)).rejects.toThrow(/unavailable/);
    expect(Boolean(await anonymous.query(api.orders.privateView, { businessId: a.businessId, orderId: order.orderId, token }))).toBe(true);
  } finally { await others.close(); await outsiderContext.close(); }
});
