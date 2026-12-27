import { test, expect, type Page } from '@playwright/test';
import type { FunctionReturnType } from 'convex/server';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
test.afterEach(async () => { for (const owner of fixtures.splice(0)) await ownerAccess(owner, false); });
const paginationOpts = { cursor: null, numItems: 20 };
async function prepare(page: Page, role: 'a' | 'b' = 'a') {
  const identity = await provisionCapabilityBusiness(await signIn(page, role)); fixtures.push(identity);
  const businessId = identity.businessId as Id<'businesses'>, client = await directClient(page);
  const customerId = await client.mutation(api.customers.create, { businessId, name: `${role} Shared contact`, phone: '9876543210', email: 'shared@example.com', notes: '' });
  const serviceId = await client.mutation(api.appointments.saveService, { businessId, details: { name: 'Private service', description: 'Saved', pricePaise: 45001, durationMinutes: null, afterBufferMinutes: null } });
  await client.mutation(api.appointments.saveSettings, { businessId, timeZone: 'Asia/Kolkata', capacity: 10, durationMinutes: 30, afterBufferMinutes: 0, startSpacingMinutes: 30, minimumNoticeMinutes: 0, horizonDays: 14, hours: Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 })) });
  await client.mutation(api.appointments.publishService, { businessId, serviceId, publish: true });
  const recordId = await client.mutation(api.appointmentManual.book, { businessId, serviceId, source: 'phone', localStartsAt: '2030-01-07T10:00', visitorName: `${role} Shared contact`, phone: '9876543210' });
  return { identity, businessId, client, customerId, recordId };
}

test('two owner sessions reassign and unlink deliberately while concurrent changes and late retries cannot steal history', async ({ page, browser }) => {
  test.setTimeout(90000);
  const owner = await prepare(page);
  const otherId = await owner.client.mutation(api.customers.create, { businessId: owner.businessId, name: 'Second shared phone person', phone: '9876543210', email: 'shared@example.com', notes: '' });
  const context = await browser.newContext();
  try {
    const secondPage = await context.newPage(); await signIn(secondPage, 'a'); const second = await directClient(secondPage);
    const command = { businessId: owner.businessId, customerId: owner.customerId, recordId: owner.recordId, kind: 'appointment' as const, expectedVersion: 0, requestKey: crypto.randomUUID() };
    expect(await Promise.all([owner.client.mutation(api.customerHistory.change, command), second.mutation(api.customerHistory.change, command)])).toEqual([1, 1]);
    for (const invalid of [{ customerId: otherId }, { expectedVersion: 1 }, { customerId: null }]) await expect(second.mutation(api.customerHistory.change, { ...command, ...invalid })).rejects.toThrow(/different association details/);
    await page.goto(`/dashboard/${owner.businessId}/customers/${owner.customerId}`);
    await secondPage.goto(`/dashboard/${owner.businessId}/customers/${otherId}`);
    const candidate = secondPage.getByRole('article', { name: `Available record ${owner.recordId}`, exact: true });
    await candidate.getByRole('button', { name: 'Reassign from a Shared contact to this customer', exact: true }).click();
    await expect(page.getByText('No associated records yet.', { exact: true })).toBeVisible();
    const moved = secondPage.getByRole('article', { name: `History record ${owner.recordId}`, exact: true });
    await expect(moved).toBeVisible();
    expect(await owner.client.mutation(api.customerHistory.change, command)).toBe(1); // Acknowledges the old result, never replays it.
    expect((await second.query(api.customerHistory.list, { businessId: owner.businessId, customerId: otherId, paginationOpts })).page).toHaveLength(1);
    const contenders = await Promise.allSettled([
      owner.client.mutation(api.customerHistory.change, { ...command, expectedVersion: 2, requestKey: crypto.randomUUID() }),
      second.mutation(api.customerHistory.change, { ...command, customerId: null, expectedVersion: 2, requestKey: crypto.randomUUID() }),
    ]);
    expect(contenders.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const failed = contenders.find(result => result.status === 'rejected') as PromiseRejectedResult;
    expect(String(failed.reason)).toContain('association changed');
    const latest = (await second.query(api.customerHistory.candidates, { businessId: owner.businessId, customerId: otherId, kind: 'appointment', paginationOpts })).page[0];
    expect(latest.version).toBe(3);
    await second.mutation(api.customerHistory.change, { ...command, customerId: otherId, expectedVersion: 3, requestKey: crypto.randomUUID() });
    await expect(moved).toBeVisible();
    await moved.getByRole('button', { name: 'Unlink from this customer', exact: true }).click();
    await expect(secondPage.getByText('No associated records yet.', { exact: true })).toBeVisible();
    expect(await owner.client.mutation(api.customerHistory.change, command)).toBe(1);
    await secondPage.reload();
    await expect(secondPage.getByText('No associated records yet.', { exact: true })).toBeVisible();
    await expect(candidate).toContainText('Associated customer: Unlinked');
    await candidate.getByRole('button', { name: 'Associate with this customer', exact: true }).click();
    await expect(moved).toBeVisible();
  } finally { await context.close(); }
});

test('identical contacts never cross business boundaries and every history operation independently checks access and real references', async ({ page, browser }) => {
  test.setTimeout(120000);
  const context = await browser.newContext();
  const outsiderContext = await browser.newContext();
  try {
    const pageB = await context.newPage();
    const [a, b] = await Promise.all([prepare(page, 'a'), prepare(pageB, 'b')]);
    const command = { businessId: a.businessId, customerId: a.customerId, recordId: a.recordId, kind: 'appointment' as const, expectedVersion: 0, requestKey: crypto.randomUUID() };
    await a.client.mutation(api.customerHistory.change, command);
    await b.client.mutation(api.customerHistory.change, { ...command, businessId: b.businessId, customerId: b.customerId, recordId: b.recordId }); // Keys are scoped to a business.
    for (const owner of [a, b]) {
      const other = owner === a ? b : a;
      expect((await owner.client.query(api.customerHistory.list, { businessId: owner.businessId, customerId: owner.customerId, paginationOpts })).page.map(row => row.recordId)).toEqual([owner.recordId]);
      await expect(owner.client.mutation(api.customerHistory.change, { ...command, businessId: owner.businessId, customerId: other.customerId, recordId: owner.recordId, requestKey: crypto.randomUUID() })).rejects.toThrow(/Customer unavailable/);
      for (const customerId of [owner.customerId, null]) await expect(owner.client.mutation(api.customerHistory.change, { ...command, businessId: owner.businessId, customerId, recordId: other.recordId, requestKey: crypto.randomUUID() })).rejects.toThrow(/Record unavailable/);
      await expect(owner.client.mutation(api.customerHistory.change, { ...command, businessId: owner.businessId, customerId: owner.customerId, recordId: owner.recordId, kind: 'order', requestKey: crypto.randomUUID() })).rejects.toThrow(/Record unavailable/);
      for (const method of ['list', 'candidates', 'spending'] as const) {
        const args = { businessId: owner.businessId, customerId: other.customerId };
        if (method === 'list') await expect(owner.client.query(api.customerHistory.list, { ...args, paginationOpts })).rejects.toThrow(/Customer unavailable/);
        else if (method === 'candidates') await expect(owner.client.query(api.customerHistory.candidates, { ...args, kind: 'appointment', paginationOpts })).rejects.toThrow(/Customer unavailable/);
        else await expect(owner.client.query(api.customerHistory.spending, args)).rejects.toThrow(/Customer unavailable/);
      }
    }
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const outsiderPage = await outsiderContext.newPage(); await signIn(outsiderPage, 'outsider'); const outsider = await directClient(outsiderPage);
    async function denied(client: ConvexHttpClient) {
      const scope = { businessId: a.businessId, customerId: a.customerId };
      await expect(client.query(api.customerHistory.list, { ...scope, paginationOpts })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.customerHistory.candidates, { ...scope, kind: 'appointment', paginationOpts })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.customerHistory.spending, scope)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.customerHistory.change, command)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.customerHistory.change, { ...command, customerId: null, expectedVersion: 1, requestKey: crypto.randomUUID() })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    for (const client of [anonymous, outsider, b.client]) await denied(client);
    await page.goto(`/dashboard/${a.businessId}/customers/${a.customerId}`);
    await expect(page.getByRole('article', { name: `History record ${a.recordId}`, exact: true })).toBeVisible();
    try {
      await ownerAccess(a.identity, false);
      await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Recorded customer history', exact: true })).toHaveCount(0);
      await denied(a.client);
    } finally { await ownerAccess(a.identity, true); }
    await page.goto(`/dashboard/${a.businessId}/customers/${b.customerId}`);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
    await expect(page.getByText('b Shared contact', { exact: true })).toHaveCount(0);
  } finally { await Promise.all([context.close(), outsiderContext.close()]); }
});

test('older persisted activity remains pageable and spending clearly bounds its newest-record coverage', async ({ page }) => {
  test.setTimeout(120000);
  const owner = await prepare(page);
  const hostname = 'history-pages.localhost';
  await owner.client.mutation(api.capabilities.save, { businessId: owner.businessId, capabilities: { commerce: false, appointments: true, forms: true } });
  const preview = await owner.client.mutation(api.capabilities.preview, { businessId: owner.businessId });
  await owner.client.mutation(api.capabilities.approve, { businessId: owner.businessId, revision: preview.revision });
  await owner.client.mutation(api.sites.saveHostname, { businessId: owner.businessId, hostname });
  await owner.client.mutation(api.sites.saveDraft, { businessId: owner.businessId, title: 'History pages', description: '', contact: 'Call' });
  const formId = await owner.client.mutation(api.forms.save, { businessId: owner.businessId, definition: { title: 'Recorded question', description: '', fields: [{ id: 'text', type: 'text', label: 'Question', required: true, choices: [] }] } });
  await owner.client.mutation(api.sites.publish, { businessId: owner.businessId });
  await owner.client.mutation(api.customerHistory.change, { businessId: owner.businessId, customerId: owner.customerId, recordId: owner.recordId, kind: 'appointment', expectedVersion: 0, requestKey: crypto.randomUUID() });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  for (let batch = 0; batch < 10; batch++) await Promise.all(Array.from({ length: 10 }, (_, index) => anonymous.mutation(api.forms.submit, { businessId: owner.businessId, hostname, formId, revision: 1, answers: [{ fieldId: 'text', value: `Saved question ${batch * 10 + index}` }] })));
  const submissions: Id<'inquirySubmissions'>[] = [];
  let cursor: string | null = null;
  do {
    const result: FunctionReturnType<typeof api.forms.listSubmissions> = await owner.client.query(api.forms.listSubmissions, { businessId: owner.businessId, formId, paginationOpts: { cursor, numItems: 20 } });
    submissions.push(...result.page.map(row => row.submissionId));
    cursor = result.isDone ? null : result.continueCursor;
  } while (cursor);
  expect(submissions).toHaveLength(100);
  // Associate oldest first to make association time disagree with record chronology.
  for (const recordId of [...submissions].reverse()) await owner.client.mutation(api.customerHistory.change, { businessId: owner.businessId, customerId: owner.customerId, recordId, kind: 'inquiry', expectedVersion: 0, requestKey: crypto.randomUUID() });
  expect(await owner.client.query(api.customerHistory.spending, { businessId: owner.businessId, customerId: owner.customerId })).toMatchObject({ complete: false, collectedPaise: 0, netPaise: 0, uncollectedPaise: 0 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/dashboard/${owner.businessId}/customers/${owner.customerId}`);
  const summary = page.getByRole('region', { name: 'Recorded spending', exact: true });
  await expect(summary).toContainText('Totals for the newest 100 associated records only.');
  await expect(page.getByRole('article', { name: /^History record / })).toHaveCount(20);
  await page.getByLabel('Record type').selectOption('inquiry');
  await expect(page.getByRole('article', { name: /^Available record / })).toHaveCount(20);
  await page.getByRole('button', { name: 'Load more available records', exact: true }).click();
  await expect(page.getByRole('article', { name: /^Available record / })).toHaveCount(40);
  for (const count of [40, 60, 80, 100, 101]) {
    await page.getByRole('button', { name: 'Load more history', exact: true }).click();
    await expect(page.getByRole('article', { name: /^History record / })).toHaveCount(count);
  }
  await expect(page.getByRole('button', { name: 'Load more history', exact: true })).toHaveCount(0);
  const oldest = page.getByRole('article', { name: `History record ${owner.recordId}`, exact: true });
  await expect(oldest).toContainText('Uncollected value: ₹450.01');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('article', { name: `History record ${submissions[0]}`, exact: true }).getByRole('button', { name: 'Unlink from this customer', exact: true }).click();
  await expect(summary).toContainText('Totals for all associated records.');
  await expect(summary).toContainText('Uncollected order/service value: ₹450.01');
});
