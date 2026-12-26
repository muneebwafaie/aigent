import { test, expect, type Locator } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';

async function save(website: Locator) {
  await website.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
}

async function publish(website: Locator) {
  await website.getByRole('button', { name: 'Publish website', exact: true }).click();
  await expect(website.getByText('Website published.', { exact: true })).toBeVisible();
}

test('Basic template switching retains content, immutable media and settings while adjustments and layout stay private until publication', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const owner = await provisionCapabilityBusiness(await signIn(page, 'a'));
  const businessId = owner.businessId as Id<'businesses'>;
  const visitors = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const client = await directClient(page);
    // An existing website without a template identifier remains the Classic design.
    await client.mutation(api.sites.saveDraft, { businessId, title: 'Asha retained collection', description: 'Cotton for every day.', contact: 'Visit our Pune studio.' });
    await client.mutation(api.sites.saveHostname, { businessId, hostname: 'template-basic.localhost' });
    await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
    await page.goto(`/dashboard/${businessId}`);
    const website = page.getByRole('region', { name: 'Website', exact: true });
    await expect(website.getByLabel('Website template', { exact: true })).toHaveValue('classic');
    await website.getByLabel('Brand name', { exact: true }).fill('Asha cotton');
    await website.getByLabel('Accent color').fill('#8b2456');
    await website.getByLabel('Background color').fill('#fff5ed');
    await website.getByLabel('Text color').fill('#292121');
    await website.getByLabel('Website font').selectOption('serif');
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 24; canvas.height = 16;
      const context = canvas.getContext('2d')!; context.fillStyle = '#8b2456'; context.fillRect(0, 0, 24, 16);
      return canvas.toDataURL('image/png').split(',')[1];
    }), 'base64');
    await website.getByLabel('Brand image', { exact: true }).setInputFiles({ name: 'brand.png', mimeType: 'image/png', buffer: png });
    await expect(website.getByRole('img', { name: 'Brand image preview' })).toBeVisible();
    await website.getByLabel('Brand image description').fill('Retained brand mark');
    await website.getByLabel('Section to add').selectOption('image');
    await website.getByRole('button', { name: 'Add section', exact: true }).click();
    const section = website.getByRole('group', { name: 'Website section', exact: true }).first();
    await section.getByLabel('Section heading').fill('Woven in Pune');
    await section.getByLabel('Section text').fill('A collection with a story.');
    await section.getByLabel('Text alignment').selectOption('center');
    await section.getByLabel('Section image', { exact: true }).setInputFiles({ name: 'collection.png', mimeType: 'image/png', buffer: png });
    await expect(section.getByRole('img', { name: 'Section image preview' })).toBeVisible();
    await section.getByLabel('Image description').fill('Retained collection image');
    await save(website);
    await publish(website);
    const original = await client.query(api.sites.getDraft, { businessId });
    const mediaUrl = `${original.mediaBase}/media/published?businessId=${businessId}&mediaId=${original.draft.design!.sections[0].imageId}&hostname=template-basic.localhost`;
    expect(await (await request.get(mediaUrl)).body()).toEqual(png);
    const storefront = await visitors.newPage();
    await storefront.goto('http://template-basic.localhost:3000');
    const title = storefront.getByRole('heading', { name: 'Asha retained collection', exact: true });
    const collection = storefront.getByRole('heading', { name: 'Woven in Pune', exact: true });
    const originalTitle = await title.boundingBox();
    const originalCollection = await collection.boundingBox();
    expect(originalCollection!.y).toBeGreaterThan(originalTitle!.y + originalTitle!.height);
    const started = await storefront.evaluate(() => performance.timeOrigin);

    await website.getByLabel('Website template', { exact: true }).selectOption('studio');
    const adjustments = website.getByRole('region', { name: 'Template adjustments', exact: true });
    await expect(adjustments).toContainText('Studio displays section text left aligned');
    await expect(adjustments).toContainText('wider crop');
    await expect(website.getByRole('button', { name: 'Publish website', exact: true })).toBeDisabled();
    await save(website);
    await page.reload();
    await expect(website.getByLabel('Website template', { exact: true })).toHaveValue('studio');
    await expect(website.getByLabel('Website title')).toHaveValue('Asha retained collection');
    await expect(website.getByLabel('Website description')).toHaveValue('Cotton for every day.');
    await expect(website.getByLabel('Contact details')).toHaveValue('Visit our Pune studio.');
    await expect(website.getByLabel('Brand name', { exact: true })).toHaveValue('Asha cotton');
    await expect(website.getByLabel('Accent color')).toHaveValue('#8b2456');
    await expect(website.getByLabel('Background color')).toHaveValue('#fff5ed');
    await expect(website.getByLabel('Text color')).toHaveValue('#292121');
    await expect(website.getByLabel('Website font')).toHaveValue('serif');
    await expect(section.getByLabel('Text alignment')).toHaveValue('center');
    const switched = await client.query(api.sites.getDraft, { businessId });
    expect(switched.draft).toEqual({ ...original.draft, design: { ...original.draft.design, templateId: 'studio' } });
    expect(await client.query(api.capabilities.get, { businessId })).toMatchObject({ approved: true, draft: { commerce: false, appointments: false, forms: false } });
    await website.getByRole('button', { name: 'Preview draft', exact: true }).click();
    const preview = website.getByRole('region', { name: 'Draft preview', exact: true });
    await expect(preview.getByRole('img', { name: 'Retained collection image' })).toBeVisible();
    await expect(preview.getByRole('heading', { name: 'Woven in Pune', exact: true })).toHaveCSS('text-align', 'left');
    await expect(collection).toHaveCSS('text-align', 'center');
    expect(await title.boundingBox()).toEqual(originalTitle);
    expect(await collection.boundingBox()).toEqual(originalCollection);
    expect(await (await request.get(mediaUrl)).body()).toEqual(png);
    await publish(website);
    await expect(collection).toHaveCSS('text-align', 'left');
    const studioTitle = await title.boundingBox();
    const studioCollection = await collection.boundingBox();
    expect(studioCollection!.x).toBeGreaterThan(studioTitle!.x + studioTitle!.width);
    await expect(storefront.getByRole('main')).toHaveCSS('background-color', 'rgb(255, 245, 237)');
    await expect(storefront.getByRole('main')).toHaveCSS('font-family', /Georgia/);
    await expect(storefront.getByRole('img', { name: 'Retained brand mark' })).toBeVisible();
    await expect(storefront.getByText('Visit our Pune studio.', { exact: true })).toBeVisible();
    expect(await storefront.evaluate(() => performance.timeOrigin)).toBe(started);
    for (const width of [390, 1280]) {
      await storefront.setViewportSize({ width, height: 900 });
      await expect(collection).toBeVisible();
      expect(await storefront.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await website.getByLabel('Website template', { exact: true }).selectOption('classic');
    await save(website);
    await expect(preview.getByRole('heading', { name: 'Woven in Pune', exact: true })).toHaveCSS('text-align', 'center');
    await expect(collection).toHaveCSS('text-align', 'left');
    expect(await (await request.get(mediaUrl)).body()).toEqual(png);
  } finally { await visitors.close(); await ownerAccess(owner, false); }
});

test('premium customization stays private, direct publication tampering fails, and independent businesses keep their eligible publications', async ({ page, browser, request }) => {
  test.setTimeout(150_000);
  const contextB = await browser.newContext();
  const visitors = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageB = await contextB.newPage();
  const [a, b] = await Promise.all([
    signIn(page, 'a').then(provisionCapabilityBusiness),
    signIn(pageB, 'b').then(provisionCapabilityBusiness),
  ]);
  const aId = a.businessId as Id<'businesses'>;
  const bId = b.businessId as Id<'businesses'>;
  try {
    const [clientA, clientB] = await Promise.all([directClient(page), directClient(pageB)]);
    for (const [client, businessId, hostname, title] of [
      [clientA, aId, 'template-premium-a.localhost', 'Asha live Classic'],
      [clientB, bId, 'template-premium-b.localhost', 'Bela live Studio'],
    ] as const) {
      await client.mutation(api.sites.saveDraft, { businessId, title, description: 'Owner-approved public content.', contact: 'Contact the shop.' });
      await client.mutation(api.sites.saveHostname, { businessId, hostname });
      await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
      await client.mutation(api.sites.publish, { businessId });
    }
    await Promise.all([page.goto(`/dashboard/${aId}`), pageB.goto(`/dashboard/${bId}`)]);
    const websiteA = page.getByRole('region', { name: 'Website', exact: true });
    const websiteB = pageB.getByRole('region', { name: 'Website', exact: true });
    await websiteB.getByLabel('Website template', { exact: true }).selectOption('studio');
    await save(websiteB);
    await publish(websiteB);
    const storefrontA = await visitors.newPage();
    const storefrontB = await visitors.newPage();
    await Promise.all([storefrontA.goto('http://template-premium-a.localhost:3000'), storefrontB.goto('http://template-premium-b.localhost:3000')]);
    await expect(storefrontA.getByRole('heading', { name: 'Asha live Classic', exact: true })).toBeVisible();
    await expect(storefrontB.getByRole('heading', { name: 'Bela live Studio', exact: true })).toBeVisible();

    await expect(websiteA.getByLabel('Website template', { exact: true }).getByRole('option', { name: 'Editorial · Premium preview', exact: true })).toHaveCount(1);
    await websiteA.getByLabel('Website template', { exact: true }).selectOption('editorial');
    await expect(websiteA.getByText('Premium preview only. Editorial is not included with Basic. You can customize and preview it, then choose an included template to publish.', { exact: true })).toBeVisible();
    await websiteA.getByLabel('Website title').fill('PRIVATE editorial collection');
    await websiteA.getByLabel('Brand name', { exact: true }).fill('Asha editorial');
    await websiteA.getByLabel('Website font').selectOption('rounded');
    await websiteA.getByLabel('Accent color').fill('#662233');
    await websiteA.getByLabel('Background color').fill('#fff1e8');
    for (const [heading, body] of [['Editorial story', 'Private cotton story.'], ['Editorial visit', 'Private studio visit.']]) {
      await websiteA.getByRole('button', { name: 'Add section', exact: true }).click();
      const section = websiteA.getByRole('group', { name: 'Website section', exact: true }).last();
      await section.getByLabel('Section heading').fill(heading);
      await section.getByLabel('Section text').fill(body);
      await section.getByLabel('Text alignment').selectOption('center');
    }
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 18; canvas.height = 18;
      canvas.getContext('2d')!.fillRect(0, 0, 18, 18);
      return canvas.toDataURL('image/png').split(',')[1];
    }), 'base64');
    await websiteA.getByLabel('Brand image', { exact: true }).setInputFiles({ name: 'editorial.png', mimeType: 'image/png', buffer: png });
    await expect(websiteA.getByRole('img', { name: 'Brand image preview' })).toBeVisible();
    await websiteA.getByLabel('Brand image description').fill('Private editorial mark');
    await save(websiteA);
    await page.reload();
    await expect(websiteA.getByLabel('Website template', { exact: true })).toHaveValue('editorial');
    await expect(websiteA.getByLabel('Website font')).toHaveValue('rounded');
    await expect(websiteA.getByLabel('Accent color')).toHaveValue('#662233');
    await expect(websiteA.getByRole('button', { name: 'Publish website', exact: true })).toBeDisabled();
    await websiteA.getByRole('button', { name: 'Preview draft', exact: true }).click();
    const preview = websiteA.getByRole('region', { name: 'Draft preview', exact: true });
    await expect(preview.getByText('Saved template: Editorial', { exact: true })).toBeVisible();
    await expect(preview.getByRole('heading', { name: 'PRIVATE editorial collection', exact: true })).toHaveCSS('text-align', 'center');
    await expect(preview.getByRole('img', { name: 'Private editorial mark' })).toBeVisible();
    await expect.poll(() => preview.getByRole('img', { name: 'Private editorial mark' }).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(18);
    const first = await preview.getByRole('heading', { name: 'Editorial story', exact: true }).boundingBox();
    const second = await preview.getByRole('heading', { name: 'Editorial visit', exact: true }).boundingBox();
    expect(second!.x).toBeGreaterThan(first!.x + first!.width);
    await websiteA.getByLabel('Preview width').selectOption('phone');
    const phoneFirst = await preview.getByRole('heading', { name: 'Editorial story', exact: true }).boundingBox();
    const phoneSecond = await preview.getByRole('heading', { name: 'Editorial visit', exact: true }).boundingBox();
    expect(phoneSecond!.y).toBeGreaterThan(phoneFirst!.y + phoneFirst!.height);

    const saved = await clientA.query(api.sites.getDraft, { businessId: aId });
    const logoUrl = `${saved.mediaBase}/media/published?businessId=${aId}&mediaId=${saved.draft.design!.logoId}&hostname=template-premium-a.localhost`;
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const publicA = () => anonymous.query(api.sites.published, { businessId: aId, hostname: 'template-premium-a.localhost' });
    const before = await publicA();
    const capabilities = page.getByRole('region', { name: 'Business capabilities', exact: true });
    await capabilities.getByRole('checkbox', { name: 'Appointments', exact: true }).check();
    await capabilities.getByRole('button', { name: 'Save capabilities', exact: true }).click();
    await expect(capabilities.getByText('Capabilities saved as a draft. Your live website has not changed.', { exact: true })).toBeVisible();
    await capabilities.getByRole('button', { name: 'Preview capability draft', exact: true }).click();
    await capabilities.getByRole('button', { name: 'Approve capability draft', exact: true }).click();
    await expect(capabilities.getByText('Capability draft approved. Publish your website to make it public.', { exact: true })).toBeVisible();
    await expect(clientA.mutation(api.sites.publish, { businessId: aId })).rejects.toThrow(/Editorial is not included with Basic/);
    // An older caller omitting design must preserve the ineligible saved template.
    await clientA.mutation(api.sites.saveDraft, { businessId: aId, title: saved.draft.title, description: saved.draft.description, contact: saved.draft.contact });
    await expect(clientA.mutation(api.sites.publish, { businessId: aId })).rejects.toThrow(/Editorial is not included with Basic/);
    await expect(clientA.mutation(makeFunctionReference<'mutation'>('sites:publish'), { businessId: aId, tier: 'professional', templateEligible: true })).rejects.toThrow(/extra field|validator/i);
    await expect(clientA.mutation(makeFunctionReference<'mutation'>('sites:saveDraft'), { businessId: aId, ...saved.draft, design: { ...saved.draft.design, templateId: 'unregistered-layout' } })).rejects.toThrow(/validator|literal/i);
    await expect(clientA.mutation(makeFunctionReference<'mutation'>('sites:saveDraft'), { businessId: aId, ...saved.draft, design: { ...saved.draft.design, basicEligible: true } })).rejects.toThrow(/extra field|validator/i);
    await expect(clientB.mutation(api.sites.saveDraft, { businessId: aId, ...saved.draft })).rejects.toThrow(/unavailable to your account/);
    await expect(clientB.mutation(api.sites.publish, { businessId: aId })).rejects.toThrow(/unavailable to your account/);
    await expect(clientB.query(api.sites.getDraft, { businessId: aId })).rejects.toThrow(/unavailable to your account/);
    await expect(clientA.mutation(api.sites.publish, { businessId: bId })).rejects.toThrow(/unavailable to your account/);
    await expect(clientB.mutation(api.sites.saveDraft, { businessId: bId, ...saved.draft })).rejects.toThrow(/image is unavailable to this business/);
    await expect(anonymous.mutation(api.sites.publish, { businessId: aId })).rejects.toThrow(/Sign in again/);
    expect(await publicA()).toEqual(before);
    expect((await request.get(logoUrl)).status()).toBe(404);
    for (const [host, title, other] of [
      ['template-premium-a.localhost', 'Asha live Classic', 'Bela live Studio'],
      ['template-premium-b.localhost', 'Bela live Studio', 'Asha live Classic'],
    ]) {
      const response = await request.get(`http://${host}:3000`);
      expect(response.status()).toBe(200);
      const html = await response.text();
      expect(html).toContain(title);
      expect(html).not.toContain(other);
      expect(html).not.toContain('PRIVATE editorial');
      expect(html).not.toContain(saved.draft.design!.logoId);
    }
    expect(await anonymous.query(api.sites.published, { businessId: bId, hostname: 'template-premium-a.localhost' })).toBeNull();
    await expect(storefrontA.getByRole('heading', { name: 'Asha live Classic', exact: true })).toBeVisible();
    await expect(storefrontB.getByRole('heading', { name: 'Bela live Studio', exact: true })).toBeVisible();

    // Returning to an included layout retains customization and the approved capability revision.
    await websiteA.getByLabel('Website template', { exact: true }).selectOption('studio');
    await save(websiteA);
    await expect(websiteA.getByRole('button', { name: 'Publish website', exact: true })).toBeEnabled();
    expect(await clientA.query(api.capabilities.get, { businessId: aId })).toMatchObject({ approved: true, draft: { commerce: false, appointments: true, forms: false } });
    const oldApproval = await clientA.query(api.capabilities.get, { businessId: aId });
    await capabilities.getByRole('checkbox', { name: 'Inquiry forms', exact: true }).check();
    await capabilities.getByRole('button', { name: 'Save capabilities', exact: true }).click();
    await expect(capabilities.getByText('Capabilities saved as a draft. Your live website has not changed.', { exact: true })).toBeVisible();
    await expect(websiteA.getByRole('button', { name: 'Publish website', exact: true })).toBeDisabled();
    await expect(clientA.mutation(api.sites.publish, { businessId: aId })).rejects.toThrow(/Preview and approve the current capability draft/);
    await expect(clientA.mutation(api.capabilities.approve, { businessId: aId, revision: oldApproval.revision })).rejects.toThrow(/Preview the current capability draft/);
    await capabilities.getByRole('button', { name: 'Preview capability draft', exact: true }).click();
    await capabilities.getByRole('button', { name: 'Approve capability draft', exact: true }).click();
    await expect(capabilities.getByText('Capability draft approved. Publish your website to make it public.', { exact: true })).toBeVisible();
    await publish(websiteA);
    await expect(storefrontA.getByRole('heading', { name: 'PRIVATE editorial collection', exact: true })).toBeVisible();
    await expect(storefrontA.getByRole('img', { name: 'Private editorial mark' })).toBeVisible();
    expect(await (await request.get(logoUrl)).body()).toEqual(png);
    expect(await publicA()).toMatchObject({ design: { templateId: 'studio', brandName: 'Asha editorial', font: 'rounded', accentColor: '#662233' }, capabilities: { commerce: false, appointments: true, forms: true } });
    await expect(storefrontB.getByRole('heading', { name: 'Bela live Studio', exact: true })).toBeVisible();
    await ownerAccess(a, false);
    await expect(clientA.mutation(api.sites.saveDraft, { businessId: aId, ...saved.draft })).rejects.toThrow(/unavailable to your account/);
    await expect(clientA.mutation(api.sites.publish, { businessId: aId })).rejects.toThrow(/unavailable to your account/);
  } finally {
    await visitors.close(); await contextB.close();
    await Promise.all([ownerAccess(a, false), ownerAccess(b, false)]);
  }
});
