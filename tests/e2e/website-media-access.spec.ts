import { test, expect, type Page } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, ownerAccess } from './support';

async function image(page: Page) {
  return Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 24; canvas.height = 16;
    const context = canvas.getContext('2d')!; context.fillStyle = '#136f63'; context.fillRect(0, 0, 24, 16);
    return canvas.toDataURL('image/png').split(',')[1];
  }), 'base64');
}

// Use the actual browser session; bearer values never leave the browser or enter URLs/artifacts.
async function authenticatedRequest(page: Page, url: string, body?: Buffer, type = 'image/png') {
  return page.evaluate(async ({ url, body, type }) => {
    const token = await window.Clerk.session?.getToken({ template: 'convex' });
    const result = await fetch(url, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': type } : {}) }, ...(body ? { body: new Uint8Array(body) } : {}), cache: 'no-store' });
    return { status: result.status, bytes: Array.from(new Uint8Array(await result.arrayBuffer())) };
  }, { url, body: body ? [...body] : undefined, type });
}

test('media ownership and retrieval reject anonymous, unrelated, cross-business and revoked owners', async ({ page, browser, request }) => {
  test.setTimeout(120000);
  const contextB = await browser.newContext();
  const outsiderContext = await browser.newContext();
  let restore: (() => Promise<void>) | undefined;
  try {
    const pageB = await contextB.newPage();
    const outsiderPage = await outsiderContext.newPage();
    const [a, b] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b'), signIn(outsiderPage, 'outsider')]);
    const aId = a.businessId as Id<'businesses'>;
    const bId = b.businessId as Id<'businesses'>;
    await Promise.all([page.goto(`/dashboard/${aId}`), pageB.goto(`/dashboard/${bId}`)]);
    const websiteA = page.getByRole('region', { name: 'Website', exact: true });
    const websiteB = pageB.getByRole('region', { name: 'Website', exact: true });
    const png = await image(page);
    await Promise.all([websiteA.getByLabel('Website title').fill('Media owner A private draft'), websiteB.getByLabel('Website title').fill('Media owner B private draft')]);
    await Promise.all([
      websiteA.getByLabel('Brand image', { exact: true }).setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png }),
      websiteB.getByLabel('Brand image', { exact: true }).setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: png }),
    ]);
    await Promise.all([expect(websiteA.getByRole('img', { name: 'Brand image preview' })).toBeVisible(), expect(websiteB.getByRole('img', { name: 'Brand image preview' })).toBeVisible()]);
    await Promise.all([websiteA.getByRole('button', { name: 'Save draft', exact: true }).click(), websiteB.getByRole('button', { name: 'Save draft', exact: true }).click()]);
    await Promise.all([expect(websiteA.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible(), expect(websiteB.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible()]);
    const [clientA, clientB, outsider] = await Promise.all([directClient(page), directClient(pageB), directClient(outsiderPage)]);
    const [savedA, savedB] = await Promise.all([clientA.query(api.sites.getDraft, { businessId: aId }), clientB.query(api.sites.getDraft, { businessId: bId })]);
    const aMedia = savedA.draft.design!.logoId!;
    const bMedia = savedB.draft.design!.logoId!;
    const privateUrl = (businessId: string, mediaId: string) => `${savedA.mediaBase}/media/private?businessId=${businessId}&mediaId=${mediaId}`;
    const uploadUrl = (businessId: string) => `${savedA.mediaBase}/media/upload?businessId=${businessId}`;
    expect((await authenticatedRequest(page, privateUrl(aId, aMedia))).bytes).toEqual([...png]);
    expect((await authenticatedRequest(pageB, privateUrl(bId, bMedia))).status).toBe(200);
    for (const [caller, businessId, mediaId] of [[page, aId, bMedia], [page, bId, bMedia], [pageB, bId, aMedia], [pageB, aId, aMedia], [outsiderPage, aId, aMedia]] as const) {
      expect((await authenticatedRequest(caller, privateUrl(businessId, mediaId))).status).toBe(403);
    }
    expect((await request.get(privateUrl(aId, aMedia))).status()).toBe(401);
    expect((await request.post(uploadUrl(aId), { headers: { 'Content-Type': 'image/png' }, data: png })).status()).toBe(401);
    for (const [caller, businessId] of [[page, bId], [pageB, aId], [outsiderPage, aId]] as const) {
      expect((await authenticatedRequest(caller, uploadUrl(businessId), png)).status).toBe(403);
    }
    await expect(clientA.mutation(api.sites.saveDraft, { businessId: aId, ...savedA.draft, design: { ...savedA.draft.design!, logoId: bMedia } })).rejects.toThrow(/image is unavailable to this business/);
    await expect(clientB.mutation(api.sites.saveDraft, { businessId: bId, ...savedB.draft, design: { ...savedB.draft.design!, logoId: aMedia } })).rejects.toThrow(/image is unavailable to this business/);
    await expect(clientA.mutation(api.sites.saveDraft, { businessId: aId, ...savedA.draft, design: { ...savedA.draft.design!, sections: [{ id: 'foreign-image', kind: 'image', heading: 'Foreign image', body: '', align: 'left', imageId: bMedia }] } })).rejects.toThrow(/image is unavailable to this business/);
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    for (const caller of [clientB, outsider, anonymous]) {
      await expect(caller.mutation(api.sites.saveDraft, { businessId: aId, ...savedA.draft })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    await page.reload(); await pageB.reload();
    await expect(websiteA.getByLabel('Website title')).toHaveValue('Media owner A private draft');
    await expect(websiteB.getByLabel('Website title')).toHaveValue('Media owner B private draft');
    expect((await clientA.query(api.sites.getDraft, { businessId: aId })).draft.design!.logoId).toBe(aMedia);
    expect((await clientB.query(api.sites.getDraft, { businessId: bId })).draft.design!.logoId).toBe(bMedia);
    await websiteA.getByLabel('Website hostname').fill('access-media-a.localhost');
    await websiteA.getByRole('button', { name: 'Save website address' }).click();
    await expect(websiteA.getByText('Website address saved.', { exact: true })).toBeVisible();
    await websiteA.getByRole('button', { name: 'Publish website', exact: true }).click();
    await expect(websiteA.getByText('Website published.', { exact: true })).toBeVisible();
    const publicUrl = `${savedA.mediaBase}/media/published?businessId=${aId}&mediaId=${aMedia}&hostname=access-media-a.localhost`;
    expect((await request.get(publicUrl)).status()).toBe(200);
    expect((await request.get(`${savedA.mediaBase}/media/published?businessId=${bId}&mediaId=${aMedia}&hostname=access-media-a.localhost`)).status()).toBe(404);
    expect((await request.get(`${savedA.mediaBase}/media/published?businessId=${aId}&mediaId=${bMedia}&hostname=access-media-a.localhost`)).status()).toBe(404);
    await ownerAccess(a, false); restore = () => ownerAccess(a, true);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
    await expect(websiteA).toHaveCount(0);
    expect((await authenticatedRequest(page, privateUrl(aId, aMedia))).status).toBe(403);
    expect((await authenticatedRequest(page, uploadUrl(aId), png)).status).toBe(403);
    await expect(clientA.mutation(api.sites.saveDraft, { businessId: aId, ...savedA.draft })).rejects.toThrow(/unavailable to your account/);
    await expect(clientA.mutation(api.sites.publish, { businessId: aId })).rejects.toThrow(/unavailable to your account/);
    expect((await request.get(publicUrl)).status()).toBe(200);
  } finally { if (restore) await restore(); await contextB.close(); await outsiderContext.close(); }
});

test('invalid image contents, oversized files and untrusted appearance input preserve the saved website', async ({ page }) => {
  test.setTimeout(60000);
  const owner = await signIn(page, 'a');
  const businessId = owner.businessId as Id<'businesses'>;
  await page.goto(`/dashboard/${businessId}`);
  const website = page.getByRole('region', { name: 'Website', exact: true });
  await website.getByLabel('Website title').fill('Validation preserves this saved website');
  await website.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
  const client = await directClient(page);
  const saved = await client.query(api.sites.getDraft, { businessId });
  const uploadUrl = `${saved.mediaBase}/media/upload?businessId=${businessId}`;
  await website.getByLabel('Brand image', { exact: true }).setInputFiles({ name: 'script.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg onload="alert(1)"/>') });
  await expect(website.getByText('Choose a PNG, JPEG or WebP image up to 2 MB.', { exact: true })).toBeVisible();
  expect((await authenticatedRequest(page, uploadUrl, Buffer.from('<svg onload="alert(1)"/>'), 'image/svg+xml')).status).toBe(415);
  expect((await authenticatedRequest(page, uploadUrl, Buffer.from('<html>not a PNG</html>'), 'image/png')).status).toBe(400);
  const largeStatus = await page.evaluate(async url => {
    const token = await window.Clerk.session?.getToken({ template: 'convex' });
    const result = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, body: new Uint8Array(2 * 1024 * 1024 + 1) });
    return result.status;
  }, uploadUrl);
  expect(largeStatus).toBe(413);
  const save = makeFunctionReference<'mutation'>('sites:saveDraft');
  for (const design of [
    { ...saved.draft.design, accentColor: 'url(javascript:alert(1))' },
    { ...saved.draft.design, font: 'arbitrary-font' },
    { ...saved.draft.design, css: 'body { display:none }' },
    { ...saved.draft.design, sections: Array.from({ length: 13 }, (_, index) => ({ id: `section-${index}`, kind: 'text', heading: 'Too many', body: '', align: 'left' })) },
    { ...saved.draft.design, sections: [{ id: 'same', kind: 'text', heading: 'First', body: '', align: 'left' }, { id: 'same', kind: 'text', heading: 'Duplicate', body: '', align: 'left' }] },
    { ...saved.draft.design, sections: [{ id: 'bad-code', kind: 'html', heading: 'Custom code', body: '<script>alert(1)</script>', align: 'left' }] },
  ]) await expect(client.mutation(save, { businessId, ...saved.draft, design })).rejects.toThrow();
  expect((await client.query(api.sites.getDraft, { businessId })).draft).toEqual(saved.draft);
  await page.reload();
  await expect(website.getByLabel('Website title')).toHaveValue('Validation preserves this saved website');
});
