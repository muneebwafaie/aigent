import { test, expect, type Locator } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { signIn, directClient, ownerAccess } from './support';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

async function saveContent(website: Locator, title: string, description: string, contact = '') {
  await website.getByLabel('Website title').fill(title);
  await website.getByLabel('Website description').fill(description);
  await website.getByLabel('Contact details').fill(contact);
  await website.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
}

async function saveAddress(website: Locator, hostname: string) {
  await website.getByLabel('Website hostname').fill(hostname);
  await website.getByRole('button', { name: 'Save website address' }).click();
  await expect(website.getByText('Website address saved.', { exact: true })).toBeVisible();
}

async function publishWebsite(website: Locator) {
  await website.getByRole('button', { name: 'Publish website', exact: true }).click();
  await expect(website.getByText('Website published.', { exact: true })).toBeVisible();
}

test('an owner saves and previews a private website draft without publishing it', async ({ page, request }) => {
  const owner = await signIn(page, 'a');
  await page.goto(`/dashboard/${owner.businessId}`);
  const website = page.getByRole('region', { name: 'Website' });
  await expect(website.getByRole('button', { name: 'Publish website', exact: true })).toBeDisabled();
  await website.getByLabel('Website title').fill('Asha — private first draft');
  await website.getByLabel('Website description').fill('Unannounced collection, owner review only.');
  await website.getByLabel('Contact details').fill('Visit our shop in Pune.');
  await website.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
  await expect(website.getByRole('button', { name: 'Publish website', exact: true })).toBeDisabled();
  const client = await directClient(page);
  await expect(client.mutation(api.sites.publish, { businessId: owner.businessId as Id<'businesses'> })).rejects.toThrow(/Save a website address and draft before publishing/);
  await page.reload();
  await expect(website.getByLabel('Website title')).toHaveValue('Asha — private first draft');
  await website.getByRole('button', { name: 'Preview draft', exact: true }).click();
  const preview = website.getByRole('region', { name: 'Draft preview' });
  await expect(preview.getByRole('heading', { name: 'Asha — private first draft' })).toBeVisible();
  await expect(preview.getByText('Unannounced collection, owner review only.')).toBeVisible();
  const response = await request.get('/', { headers: { host: 'asha.localhost:3000' } });
  expect(response.status()).toBe(404);
  expect(await response.text()).not.toContain('Unannounced collection');
});

test('publication bootstraps a business-scoped reactive storefront while later drafts stay private', async ({ page, browser, request }) => {
  const owner = await signIn(page, 'a');
  await page.goto(`/dashboard/${owner.businessId}`);
  const website = page.getByRole('region', { name: 'Website', exact: true });
  await website.getByLabel('Website hostname').fill(' ASHA.LOCALHOST. ');
  await website.getByRole('button', { name: 'Save website address' }).click();
  await expect(website.getByLabel('Website hostname')).toHaveValue('asha.localhost');
  await expect(website.getByText('Website address saved.', { exact: true })).toBeVisible();
  expect((await request.get('http://asha.localhost:3000')).status()).toBe(404);
  await website.getByLabel('Website title').fill('Asha Clothing · open');
  await website.getByLabel('Website description').fill('Everyday cotton, made for Pune.');
  await website.getByLabel('Contact details').fill('Visit our shop in Pune.');
  await website.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
  await website.getByRole('button', { name: 'Publish website', exact: true }).click();
  await expect(website.getByText('Website published.', { exact: true })).toBeVisible();

  const visitor = await browser.newContext();
  try {
    const storefront = await visitor.newPage();
    const calls: { udfPath: string; args: unknown[] }[] = [];
    storefront.on('websocket', socket => socket.on('framesent', frame => {
      const message = JSON.parse(String(frame.payload));
      if (message.type === 'ModifyQuerySet') calls.push(...message.modifications.filter((item: { type: string }) => item.type === 'Add'));
    }));
    const response = await storefront.goto('http://asha.localhost:3000');
    expect(response?.status()).toBe(200);
    expect(await response!.text()).toContain('Everyday cotton, made for Pune.');
    await expect(storefront.getByRole('heading', { name: 'Asha Clothing · open' })).toBeVisible();
    await expect.poll(() => calls.find(call => call.udfPath === 'sites:published')?.args).toEqual([{ businessId: owner.businessId, hostname: 'asha.localhost' }]);
    expect(calls.every(call => call.args.every(args => typeof args === 'object' && args !== null && 'businessId' in args))).toBe(true);
    const documentStarted = await storefront.evaluate(() => performance.timeOrigin);

    await website.getByLabel('Website title').fill('Asha — next collection');
    await website.getByLabel('Website description').fill('Secret summer launch until the owner publishes.');
    await website.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
    await website.getByRole('button', { name: 'Preview draft', exact: true }).click();
    await expect(website.getByRole('region', { name: 'Draft preview' }).getByText('Secret summer launch until the owner publishes.')).toBeVisible();
    await expect(storefront.getByRole('heading', { name: 'Asha Clothing · open' })).toBeVisible();
    const stillLive = await request.get('http://asha.localhost:3000');
    expect(await stillLive.text()).not.toContain('Secret summer launch');

    await website.getByRole('button', { name: 'Publish website', exact: true }).click();
    await expect(website.getByText('Website published.', { exact: true })).toBeVisible();
    await expect(storefront.getByRole('heading', { name: 'Asha — next collection' })).toBeVisible();
    await expect(storefront.getByText('Secret summer launch until the owner publishes.')).toBeVisible();
    expect(await storefront.evaluate(() => performance.timeOrigin)).toBe(documentStarted);
  } finally { await visitor.close(); }
});

test('normalized website addresses are unique under concurrent claims and reserve platform entry points', async ({ page, browser, request }) => {
  test.setTimeout(60000);
  const contextB = await browser.newContext();
  try {
    const pageB = await contextB.newPage();
    const [a, b] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b')]);
    await Promise.all([page.goto(`/dashboard/${a.businessId}`), pageB.goto(`/dashboard/${b.businessId}`)]);
    const websiteA = page.getByRole('region', { name: 'Website', exact: true });
    const websiteB = pageB.getByRole('region', { name: 'Website', exact: true });
    await websiteA.getByLabel('Website hostname').fill(' ASHA-FIRST.LOCALHOST. ');
    await websiteA.getByRole('button', { name: 'Save website address' }).click();
    await expect(websiteA.getByLabel('Website hostname')).toHaveValue('asha-first.localhost');
    await websiteA.getByLabel('Website hostname').fill(' ASHA-FIRST.LOCALHOST.:3000 ');
    await websiteA.getByRole('button', { name: 'Save website address' }).click();
    await expect(websiteA.getByLabel('Website hostname')).toHaveValue('asha-first.localhost');

    await websiteB.getByLabel('Website hostname').fill('ASHA-FIRST.LOCALHOST.');
    await websiteB.getByRole('button', { name: 'Save website address' }).click();
    await expect(websiteB.getByText('This website address is already in use. Choose another.', { exact: true })).toBeVisible();
    await websiteA.getByLabel('Website hostname').fill('login.localhost');
    await websiteA.getByRole('button', { name: 'Save website address' }).click();
    await expect(websiteA.getByText('This hostname is reserved for the platform.', { exact: true })).toBeVisible();
    const [clientA, clientB] = await Promise.all([directClient(page), directClient(pageB)]);
    const aId = a.businessId as Id<'businesses'>;
    const bId = b.businessId as Id<'businesses'>;
    for (const hostname of ['dashboard.localhost', 'login.localhost', 'localhost', 'auth.localhost']) {
      await expect(clientA.mutation(api.sites.saveHostname, { businessId: aId, hostname })).rejects.toThrow(/reserved for the platform/);
      expect((await request.get('/', { headers: { host: `${hostname}:3000` } })).status()).toBe(hostname === 'localhost' ? 200 : 404);
    }
    for (const hostname of ['shop.example.com', 'nested.shop.localhost', 'https://shop.localhost', 'bad_name.localhost', '-bad.localhost', 'bad..localhost']) {
      await expect(clientA.mutation(api.sites.saveHostname, { businessId: aId, hostname })).rejects.toThrow(/platform subdomain|valid website hostname/);
    }
    const claims = await Promise.allSettled([
      clientA.mutation(api.sites.saveHostname, { businessId: aId, hostname: 'SHARED.LOCALHOST.' }),
      clientB.mutation(api.sites.saveHostname, { businessId: bId, hostname: 'shared.localhost' }),
    ]);
    expect(claims.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(claims.filter(result => result.status === 'rejected')).toHaveLength(1);
    const winner = claims[0].status === 'fulfilled' ? { client: clientA, id: aId, name: 'Registry A' } : { client: clientB, id: bId, name: 'Registry B' };
    const loser = claims[0].status === 'fulfilled' ? { client: clientB, id: bId } : { client: clientA, id: aId };
    await winner.client.mutation(api.sites.saveDraft, { businessId: winner.id, title: winner.name, description: 'One address, one business.', contact: '' });
    await winner.client.mutation(api.sites.publish, { businessId: winner.id });
    await expect(loser.client.mutation(api.sites.saveHostname, { businessId: loser.id, hostname: 'Shared.Localhost:3000' })).rejects.toThrow(/already in use/);
    const published = await request.get('http://shared.localhost:3000');
    expect(published.status()).toBe(200);
    expect(await published.text()).toContain(winner.name);
  } finally { await contextB.close(); }
});

test('alternating business hosts ignore spoofed context, keep drafts private and invalidate moved addresses', async ({ page, browser, request }) => {
  test.setTimeout(60000);
  const contextB = await browser.newContext();
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const pageB = await contextB.newPage();
    const [a, b] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b')]);
    await Promise.all([page.goto(`/dashboard/${a.businessId}`), pageB.goto(`/dashboard/${b.businessId}`)]);
    const websiteA = page.getByRole('region', { name: 'Website', exact: true });
    const websiteB = pageB.getByRole('region', { name: 'Website', exact: true });
    await saveAddress(websiteA, 'cache-a.localhost');
    await saveAddress(websiteB, 'cache-b.localhost');
    await saveContent(websiteA, 'Asha public collection', 'Cotton from Asha.', 'Pune shop A');
    await saveContent(websiteB, 'Bela public salon', 'Styling from Bela.', 'Pune shop B');
    await publishWebsite(websiteA);
    await publishWebsite(websiteB);
    for (const path of ['/sign-in', '/sign-up', `/dashboard/${a.businessId}`]) {
      const response = await request.get(path, { headers: { host: 'cache-a.localhost:3000', 'x-forwarded-host': 'localhost:3000', 'x-business-id': a.businessId }, maxRedirects: 0 });
      expect(response.status()).toBe(404);
    }
    await expect(websiteA.getByRole('link', { name: 'Open published website' })).toHaveAttribute('href', 'http://cache-a.localhost:3000/');
    const storefrontA = await visitors.newPage();
    const storefrontB = await visitors.newPage();
    await storefrontA.goto('http://cache-a.localhost:3000');
    await storefrontB.goto('http://cache-b.localhost:3000');
    await expect(storefrontA.getByRole('heading', { name: 'Asha public collection' })).toBeVisible();
    await expect(storefrontB.getByRole('heading', { name: 'Bela public salon' })).toBeVisible();
    await expect(storefrontA.getByRole('link', { name: /sign in|workspace/i })).toHaveCount(0);
    expect(await storefrontA.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await saveContent(websiteA, 'PRIVATE A PENDING', 'Private A draft only.');
    await saveContent(websiteB, 'PRIVATE B PENDING', 'Private B draft only.');

    const publicClient = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const aId = a.businessId as Id<'businesses'>;
    const bId = b.businessId as Id<'businesses'>;
    expect(await publicClient.query(api.sites.published, { businessId: aId, hostname: 'cache-a.localhost' })).toEqual({ businessId: aId, hostname: 'cache-a.localhost', title: 'Asha public collection', description: 'Cotton from Asha.', contact: 'Pune shop A', capabilities: { commerce: false, appointments: false, forms: false }, design: expect.any(Object), mediaBase: expect.any(String) });
    expect(await publicClient.query(api.sites.published, { businessId: bId, hostname: 'cache-a.localhost' })).toBeNull();
    expect(await publicClient.query(api.sites.published, { businessId: aId, hostname: 'cache-b.localhost' })).toBeNull();
    expect(await publicClient.query(api.sites.resolveHostname, { hostname: 'unregistered.localhost' })).toBeNull();
    for (let repeat = 0; repeat < 3; repeat++) {
      for (const [host, expected, other, spoofedId, forwardedHost] of [
        ['CACHE-A.LOCALHOST.:3000', 'Asha public collection', 'Bela public salon', b.businessId, 'cache-b.localhost:3000'],
        ['cache-b.localhost:3000', 'Bela public salon', 'Asha public collection', a.businessId, 'cache-a.localhost:3000'],
      ]) {
        const response = await request.get('/', { headers: { host, 'x-business-id': spoofedId, 'x-aigent-business-id': spoofedId, 'x-forwarded-host': forwardedHost, forwarded: `host="${forwardedHost}"` } });
        expect(response.status()).toBe(200);
        expect(response.headers()['cache-control']).toContain('no-store');
        const html = await response.text();
        expect(html).toContain(expected);
        expect(html).not.toContain(other);
        expect(html).not.toContain('PRIVATE');
        expect(html).not.toContain('Private A draft only.');
        expect(html).not.toContain('Private B draft only.');
      }
    }
    const unknown = await request.get('/', { headers: { host: 'unregistered.localhost:3000', 'x-business-id': a.businessId, 'x-aigent-business-id': a.businessId, 'x-forwarded-host': 'cache-a.localhost:3000' } });
    expect(unknown.status()).toBe(404);
    expect(await unknown.text()).not.toContain('Asha public collection');
    const owner = await request.get('/', { headers: { 'x-business-id': a.businessId, 'x-forwarded-host': 'cache-a.localhost:3000' } });
    expect(await owner.text()).toContain('Your business, in one place');

    await saveAddress(websiteA, 'moved-a.localhost');
    await expect(storefrontA.getByRole('heading', { name: 'Website unavailable' })).toBeVisible();
    await expect(storefrontB.getByRole('heading', { name: 'Bela public salon' })).toBeVisible();
    expect((await request.get('http://cache-a.localhost:3000')).status()).toBe(404);
    expect(await publicClient.query(api.sites.published, { businessId: aId, hostname: 'cache-a.localhost' })).toBeNull();
    expect(await publicClient.query(api.sites.resolveHostname, { hostname: 'moved-a.localhost' })).toEqual({ businessId: aId, hostname: 'moved-a.localhost', title: 'Asha public collection', description: 'Cotton from Asha.', contact: 'Pune shop A', capabilities: { commerce: false, appointments: false, forms: false }, design: expect.any(Object), mediaBase: expect.any(String) });
    for (const [hostname, title] of [['moved-a.localhost', 'Asha public collection'], ['cache-b.localhost', 'Bela public salon'], ['moved-a.localhost', 'Asha public collection']]) {
      await storefrontA.goto(`http://${hostname}:3000`);
      await expect(storefrontA.getByRole('heading', { name: title })).toBeVisible();
      await expect(storefrontA.getByText(/PRIVATE [AB] PENDING/)).toHaveCount(0);
    }
    await page.reload();
    await expect(page).toHaveURL(`/dashboard/${a.businessId}`);
    await expect(websiteA.getByLabel('Website hostname')).toHaveValue('moved-a.localhost');
    await expect(websiteA.getByLabel('Website title')).toHaveValue('PRIVATE A PENDING');
    await publishWebsite(websiteA);
    await expect(storefrontA.getByRole('heading', { name: 'PRIVATE A PENDING' })).toBeVisible();
    await expect(storefrontB.getByRole('heading', { name: 'Bela public salon' })).toBeVisible();
  } finally { await visitors.close(); await contextB.close(); }
});

test('private website operations enforce active business ownership for direct callers independently of routes', async ({ page, browser }) => {
  test.setTimeout(60000);
  const contextB = await browser.newContext();
  const outsiderContext = await browser.newContext();
  let restore: (() => Promise<void>) | undefined;
  try {
    const pageB = await contextB.newPage();
    const outsiderPage = await outsiderContext.newPage();
    const [a, b] = await Promise.all([signIn(page, 'a'), signIn(pageB, 'b'), signIn(outsiderPage, 'outsider')]);
    const aId = a.businessId as Id<'businesses'>;
    const bId = b.businessId as Id<'businesses'>;
    await Promise.all([page.goto(`/dashboard/${a.businessId}`), pageB.goto(`/dashboard/${b.businessId}`)]);
    const websiteA = page.getByRole('region', { name: 'Website', exact: true });
    const websiteB = pageB.getByRole('region', { name: 'Website', exact: true });
    await saveAddress(websiteA, 'private-check-a.localhost');
    await saveContent(websiteA, 'Owner A approved publication', 'This was explicitly published.');
    await publishWebsite(websiteA);
    await saveContent(websiteA, 'Owner A private review', 'Owner A secret draft.');
    await saveContent(websiteB, 'Owner B private review', 'Owner B secret draft.');
    const [clientA, clientB, outsider] = await Promise.all([directClient(page), directClient(pageB), directClient(outsiderPage)]);
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);

    async function denied(client: ConvexHttpClient, businessId: Id<'businesses'>) {
      await expect(client.query(api.sites.getDraft, { businessId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.sites.saveDraft, { businessId, title: 'Stolen draft', description: 'Unauthorized', contact: '' })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.sites.saveHostname, { businessId, hostname: 'stolen.localhost' })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.sites.publish, { businessId })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    await denied(clientA, bId);
    await denied(clientB, aId);
    await denied(anonymous, aId);
    await denied(outsider, aId);
    await expect(websiteA.getByLabel('Website title')).toHaveValue('Owner A private review');
    await expect(websiteB.getByLabel('Website title')).toHaveValue('Owner B private review');
    expect(await anonymous.query(api.sites.published, { businessId: aId, hostname: 'private-check-a.localhost' })).toEqual({ businessId: aId, hostname: 'private-check-a.localhost', title: 'Owner A approved publication', description: 'This was explicitly published.', contact: '', capabilities: { commerce: false, appointments: false, forms: false }, design: expect.any(Object), mediaBase: expect.any(String) });
    await page.goto(`/dashboard/${b.businessId}`);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Website', exact: true })).toHaveCount(0);
    await expect(page.getByText('Owner B secret draft.')).toHaveCount(0);
    await page.goto(`/dashboard/${a.businessId}`);
    await expect(websiteA.getByLabel('Website title')).toHaveValue('Owner A private review');
    await ownerAccess(a, false);
    restore = () => ownerAccess(a, true);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Website', exact: true })).toHaveCount(0);
    await denied(clientA, aId);
    expect((await anonymous.query(api.sites.published, { businessId: aId, hostname: 'private-check-a.localhost' }))?.title).toBe('Owner A approved publication');
  } finally {
    if (restore) await restore();
    await outsiderContext.close();
    await contextB.close();
  }
});
