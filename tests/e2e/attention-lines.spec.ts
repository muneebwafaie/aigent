import { test, expect } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import type { FunctionReturnType } from 'convex/server';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';

test('a fifty-line pending request pages every stock action in bounded alert pages after commerce withdrawal', async ({ page, request }) => {
  test.setTimeout(150_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page), hostname = 'attention-lines.localhost';
  try {
    await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: false, forms: false } });
    const preview = await client.mutation(api.capabilities.preview, { businessId });
    await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
    await client.mutation(api.sites.saveHostname, { businessId, hostname });
    await client.mutation(api.sites.saveDraft, { businessId, title: 'Many saved request lines', description: '', contact: '' });
    await client.mutation(api.sites.publish, { businessId });
    const site = await client.query(api.sites.getDraft, { businessId });
    const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
    const upload = await request.post(`${site.mediaBase}/media/upload?businessId=${businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64') });
    expect(upload.status()).toBe(201);
    const product = await client.mutation(api.products.save, { businessId, name: 'Saved assortment lines', description: 'Allocate every intended size', pricePaise: 10000, photoIds: [(await upload.json()).mediaId], variants: Array.from({ length: 50 }, (_, i) => ({ size: `Size ${i}`, color: 'Blue' })) });
    await client.mutation(api.products.review, { businessId, productId: product.productId });
    await client.mutation(api.products.publish, { businessId, productId: product.productId, revision: product.revision });
    for (const variant of product.variants) await client.mutation(api.stock.adjust, { businessId, productId: product.productId, variantId: variant.id, reason: 'opening', quantity: 1, note: '', expectedRevision: 0, operationId: crypto.randomUUID() });
    await client.mutation(api.orders.saveSettings, { businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter' });
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), secret = await anonymous.action(api.orderLinks.prepare, {});
    const saved = await anonymous.action(api.orderLinks.submit, { businessId, hostname, token: secret, items: product.variants.map(variant => ({ productId: product.productId, variantId: variant.id, quantity: 1, expectedUnitPricePaise: 10000 })), shopperName: 'Many pending lines', phone: '9876543210', pickupArrangement: 'Counter' });
    for (const variant of product.variants) await client.mutation(api.stock.adjust, { businessId, productId: product.productId, variantId: variant.id, reason: 'damage', quantity: 1, note: 'Allocated units unavailable', expectedRevision: 1, operationId: crypto.randomUUID() });
    await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
    await client.mutation(api.sites.publish, { businessId });
    const expected = new Set([`order-${saved.orderId}`, ...product.variants.map(variant => `stock-${variant.id}`)]), found: string[] = [];
    let cursor: string | null = null;
    do {
      const result: FunctionReturnType<typeof api.businessActivity.attention> = await client.query(api.businessActivity.attention, { businessId, currentMinute: Date.now(), paginationOpts: { numItems: 7, cursor } });
      expect(result.page.length).toBeLessThanOrEqual(7);
      for (const item of result.page) {
        found.push(item.id);
        if (item.kind === 'stock') expect(item.reasons).toContain('Insufficient online allocation for a pending request');
      }
      cursor = result.isDone ? null : result.continueCursor;
      expect(found.length).toBeLessThanOrEqual(51);
    } while (cursor);
    expect(found).toHaveLength(51); expect(new Set(found)).toEqual(expected);
  } finally { await ownerAccess(owner, false); }
});
