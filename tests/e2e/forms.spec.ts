import { test, expect, type Page } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
test.afterEach(async () => {
  for (const owner of fixtures.splice(0)) await ownerAccess(owner, false);
});

async function prepare(page: Page, role: 'a' | 'b', hostname: string) {
  const owner = await provisionCapabilityBusiness(await signIn(page, role));
  fixtures.push(owner);
  const client = await directClient(page);
  const businessId = owner.businessId as Id<'businesses'>;
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Inquiries welcome', description: 'Products and services from our shop.', contact: 'Call us for a confirmed appointment.' });
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: true, forms: true } });
  const preview = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
  return { ...owner, businessId, client, hostname };
}

async function createForm(page: Page, businessId: string, title: string) {
  await page.goto(`/dashboard/${businessId}`);
  const formsLink = page.getByRole('link', { name: 'Inquiry forms', exact: true }).first();
  await expect(formsLink).toBeVisible();
  await formsLink.click();
  await expect(page.getByRole('link', { name: 'Add form', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Add form', exact: true }).click();
  await page.getByLabel('Form title', { exact: true }).fill(title);
  await page.getByRole('button', { name: 'Add text field', exact: true }).click();
  await page.getByLabel('Field 1 label', { exact: true }).fill('Your message');
  await page.getByLabel('Field 1 required', { exact: true }).check();
  await page.getByRole('button', { name: 'Add choice field', exact: true }).click();
  await page.getByLabel('Field 2 label', { exact: true }).fill('Interested in');
  await page.getByLabel('Field 2 choices', { exact: true }).fill('Clothing\nSalon service');
  await page.getByLabel('Field 2 required', { exact: true }).check();
  await page.getByRole('button', { name: 'Add date field', exact: true }).click();
  await page.getByLabel('Field 3 label', { exact: true }).fill('Preferred date');
  await page.getByRole('button', { name: 'Save form draft', exact: true }).click();
  await expect(page.getByText('Form draft saved. Publish your website to make it public.', { exact: true })).toBeVisible();
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

async function publish(page: Page, businessId: string) {
  await page.goto(`/dashboard/${businessId}`);
  await page.getByRole('button', { name: 'Publish website', exact: true }).click();
  await expect(page.getByText('Website published.', { exact: true })).toBeVisible();
}

test('an owner configures a form, an anonymous phone visitor submits it and the owner reopens the persisted response', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const owner = await prepare(page, 'a', 'inquiries-journey.localhost');
  const formId = await createForm(page, owner.businessId, 'Ask our shop');
  await page.reload();
  await expect(page.getByLabel('Field 2 choices', { exact: true })).toHaveValue('Clothing\nSalon service');
  await page.goto(`/dashboard/${owner.businessId}`);
  const website = page.getByRole('region', { name: 'Website', exact: true });
  await website.getByLabel('Website template', { exact: true }).selectOption('studio');
  await website.getByLabel('Background color', { exact: true }).fill('#10251e');
  await website.getByLabel('Text color', { exact: true }).fill('#ffffff');
  await website.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
  await publish(page, owner.businessId);
  const visitors = await browser.newContext({ viewport: { width: 375, height: 812 } });
  try {
    const visitor = await visitors.newPage();
    await visitor.goto(`http://${owner.hostname}:3000`);
    const form = visitor.getByRole('form', { name: 'Ask our shop', exact: true });
    await expect(form).toBeVisible();
    const foreground = await form.getByText('Your message (required)', { exact: true }).evaluate(element => getComputedStyle(element).color);
    const background = await form.evaluate(element => getComputedStyle(element).backgroundColor);
    expect(foreground, 'Form labels must remain legible on their card with a white-text website theme.').not.toBe(background);
    await form.getByRole('button', { name: 'Send inquiry', exact: true }).click();
    await expect(form.getByText('Your message is required.', { exact: true })).toBeVisible();
    await expect(form.getByLabel('Your message', { exact: false })).toBeFocused();
    await expect(form.getByLabel('Your message', { exact: false })).toHaveAttribute('aria-invalid', 'true');
    await form.getByLabel('Your message', { exact: false }).fill('Please call Meera about a blue kurta.');
    await form.getByLabel('Interested in', { exact: false }).selectOption('Clothing');
    await form.getByLabel('Preferred date', { exact: false }).fill('2027-02-12');
    await form.getByRole('button', { name: 'Send inquiry', exact: true }).click();
    await expect(visitor.getByRole('status').filter({ hasText: 'Inquiry sent' })).toBeVisible();
    const confirmation = visitor.getByRole('region', { name: 'Ask our shop confirmation', exact: true });
    expect(await confirmation.evaluate(element => getComputedStyle(element).color)).not.toBe(await confirmation.evaluate(element => getComputedStyle(element).backgroundColor));
    await expect(visitor.getByText('Dates collect information only. This inquiry does not place an order or book an appointment.', { exact: true })).toBeVisible();
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto(`/dashboard/${owner.businessId}/forms/${formId}`);
    await page.getByRole('link', { name: 'Review submission', exact: true }).click();
    await expect(page.getByText('Please call Meera about a blue kurta.', { exact: true })).toBeVisible();
    await expect(page.getByText('Clothing', { exact: true })).toBeVisible();
    await expect(page.getByText('2027-02-12', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Ask our shop — submission', exact: true })).toBeVisible();
    await expect(page.getByText('Please call Meera about a blue kurta.', { exact: true })).toBeVisible();
  } finally { await visitors.close(); }
});

test('draft edits stay private until website publication and previous inquiries keep their original questions and dates', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const owner = await prepare(page, 'a', 'inquiries-versions.localhost');
  const formId = await createForm(page, owner.businessId, 'Original shop inquiry') as Id<'inquiryForms'>;
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: owner.hostname };
  expect(await anonymous.query(api.forms.published, context)).toEqual([]);
  const draft = await owner.client.query(api.forms.get, { businessId: owner.businessId, formId });
  await expect(anonymous.mutation(api.forms.submit, { ...context, formId, revision: draft.revision, answers: [] })).rejects.toThrow(/unavailable/);
  await publish(page, owner.businessId);
  const visitorContext = await browser.newContext({ viewport: { width: 375, height: 812 } });
  try {
    const visitor = await visitorContext.newPage();
    await visitor.goto(`http://${owner.hostname}:3000`);
    const started = await visitor.evaluate(() => performance.timeOrigin);
    const original = (await anonymous.query(api.forms.published, context))[0];
    expect(Object.keys(original).sort()).toEqual(['description', 'fields', 'formId', 'revision', 'title']);
    await page.goto(`/dashboard/${owner.businessId}/forms/${formId}`);
    await page.getByLabel('Form title', { exact: true }).fill('Private tailoring draft');
    await page.getByLabel('Field 1 label', { exact: true }).fill('Your tailoring request');
    await page.getByLabel('Field 2 choices', { exact: true }).fill('Alterations\nCustom fit');
    await page.getByRole('button', { name: 'Add text field', exact: true }).click();
    await page.getByLabel('Field 4 label', { exact: true }).fill('Phone for a reply');
    await page.getByLabel('Field 4 required', { exact: true }).check();
    await page.getByRole('button', { name: 'Save form draft', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Private tailoring draft', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Field 4 required', { exact: true })).toBeChecked();
    expect(await anonymous.query(api.forms.published, context)).toEqual([original]);
    await page.goto(`/dashboard/${owner.businessId}`);
    const website = page.getByRole('region', { name: 'Website', exact: true });
    await website.getByLabel('Website template', { exact: true }).selectOption('editorial');
    await website.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
    await expect(owner.client.mutation(api.sites.publish, { businessId: owner.businessId })).rejects.toThrow(/not included with Basic/);
    expect(await anonymous.query(api.forms.published, context)).toEqual([original]);
    await website.getByLabel('Website template', { exact: true }).selectOption('classic');
    await website.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
    await page.goto(`/dashboard/${owner.businessId}/forms/${formId}`);
    await expect(visitor.getByText('Private tailoring draft', { exact: true })).toHaveCount(0);
    const form = visitor.getByRole('form', { name: 'Original shop inquiry', exact: true });
    await form.getByLabel('Your message', { exact: false }).fill('Original question and answer must survive.');
    await form.getByLabel('Interested in', { exact: false }).selectOption('Clothing');
    await form.getByLabel('Preferred date', { exact: false }).fill('2027-02-12');
    await form.getByRole('button', { name: 'Send inquiry', exact: true }).click();
    await expect(visitor.getByRole('status').filter({ hasText: 'Inquiry sent' })).toBeVisible();
    // The same informational date can be sent again; no time or capacity is claimed.
    const oldAnswers = original.fields.map(field => ({ fieldId: field.id, value: field.type === 'text' ? 'Second inquiry for the same date.' : field.type === 'choice' ? 'Clothing' : '2027-02-12' }));
    await anonymous.mutation(api.forms.submit, { ...context, formId, revision: original.revision, answers: oldAnswers });
    await expect(page.getByRole('link', { name: 'Review submission', exact: true })).toHaveCount(2);
    const firstLink = await page.getByRole('link', { name: 'Review submission', exact: true }).last().getAttribute('href');
    await publish(page, owner.businessId);
    await expect(visitor.getByRole('form', { name: 'Private tailoring draft', exact: true })).toBeVisible();
    await expect(visitor.getByLabel('Phone for a reply', { exact: false })).toBeVisible();
    expect(await visitor.evaluate(() => performance.timeOrigin)).toBe(started);
    await expect(anonymous.mutation(api.forms.submit, { ...context, formId, revision: original.revision, answers: oldAnswers })).rejects.toThrow(/updated/);
    await page.goto(firstLink!);
    await expect(page.getByRole('heading', { name: 'Original shop inquiry — submission', exact: true })).toBeVisible();
    await expect(page.getByText('Your message', { exact: true })).toBeVisible();
    await expect(page.getByText('Original question and answer must survive.', { exact: true })).toBeVisible();
    await expect(page.getByText('Clothing', { exact: true })).toBeVisible();
    await expect(page.getByText('2027-02-12', { exact: true })).toBeVisible();
    await expect(page.getByText('Phone for a reply', { exact: true })).toHaveCount(0);
  } finally { await visitorContext.close(); }
});

test('the backend rejects invalid definitions and answers without saving partial inquiries and accepts optional dates', async ({ page }) => {
  test.setTimeout(90_000);
  const owner = await prepare(page, 'a', 'inquiries-validation.localhost');
  const formId = await createForm(page, owner.businessId, 'Validated inquiry') as Id<'inquiryForms'>;
  const client = await directClient(page);
  const saved = await client.query(api.forms.get, { businessId: owner.businessId, formId });
  const original = saved.draft;
  for (const invalid of [
    { ...original, title: '  ' },
    { ...original, fields: [] },
    { ...original, fields: [original.fields[0], original.fields[0]] },
    { ...original, fields: [{ ...original.fields[0], label: ' ' }] },
    { ...original, fields: [{ ...original.fields[1], choices: ['Same', 'Same'] }] },
    { ...original, fields: [{ ...original.fields[1], choices: ['Only one'] }] },
    { ...original, fields: [{ ...original.fields[0], type: 'file' as never }] },
  ]) {
    await expect(client.mutation(api.forms.save, { businessId: owner.businessId, formId, expectedRevision: saved.revision, definition: invalid })).rejects.toThrow(/title|fields|field ID|label|choices|Validator|validator/);
  }
  expect((await client.query(api.forms.get, { businessId: owner.businessId, formId })).draft).toEqual(original);
  await publish(page, owner.businessId);
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: owner.hostname };
  const live = (await anonymous.query(api.forms.published, context))[0];
  const valid = [{ fieldId: live.fields[0].id, value: 'A valid inquiry' }, { fieldId: live.fields[1].id, value: 'Clothing' }, { fieldId: live.fields[2].id, value: '2027-02-12' }];
  const request = { ...context, formId, revision: live.revision };
  for (const answers of [
    [],
    [{ ...valid[0], value: '   ' }, valid[1]],
    [{ ...valid[0], value: 'x'.repeat(2001) }, valid[1]],
    [valid[0], { ...valid[1], value: 'Not a listed choice' }],
    [valid[0], valid[1], { ...valid[2], value: '2027-02-29' }],
    [valid[0], valid[1], { ...valid[2], value: '2027-13-02' }],
    [valid[0], valid[1], { ...valid[2], value: '12/02/2027' }],
    [valid[0], valid[0], valid[1]],
    [valid[0], valid[1], { fieldId: 'made-up-field', value: 'Injected answer' }],
  ]) {
    await expect(anonymous.mutation(api.forms.submit, { ...request, answers })).rejects.toThrow(/required|2,000|listed|real date|fields shown/);
  }
  await page.goto(`/dashboard/${owner.businessId}/forms/${formId}`);
  await expect(page.getByText('No submissions yet.', { exact: true })).toBeVisible();
  // A form may collect a past date; it is information rather than booking availability.
  await anonymous.mutation(api.forms.submit, { ...request, answers: [valid[0], valid[1], { ...valid[2], value: '2000-01-01' }] });
  await anonymous.mutation(api.forms.submit, { ...request, answers: valid.slice(0, 2) });
  await expect(page.getByRole('link', { name: 'Review submission', exact: true })).toHaveCount(2);
  await page.getByRole('link', { name: 'Review submission', exact: true }).first().click();
  await expect(page.getByText('Not provided', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Form and submissions', exact: true }).click();
  await page.getByRole('button', { name: 'Remove field 3', exact: true }).click();
  await page.getByRole('button', { name: 'Save form draft', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save form draft', exact: true })).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel('Field 3 label', { exact: true })).toHaveCount(0);
  await expect(client.mutation(api.forms.save, { businessId: owner.businessId, formId, expectedRevision: saved.revision, definition: original })).rejects.toThrow(/changed/);
  await expect(page.getByRole('link', { name: 'Review submission', exact: true })).toHaveCount(2);
});

const privateDefinition = { title: 'Private review inquiry', description: '', fields: [{ id: 'message', label: 'Message', type: 'text' as const, required: true, choices: [] }] };
const paginationOpts = { cursor: null, numItems: 20 };

test('concurrent businesses isolate published forms and private responses against reference tampering, anonymous callers and revoked owners', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const contextB = await browser.newContext(), unrelated = await browser.newContext();
  try {
    const pageB = await contextB.newPage(), outsiderPage = await unrelated.newPage();
    const [a, b] = await Promise.all([prepare(page, 'a', 'inquiries-private-a.localhost'), prepare(pageB, 'b', 'inquiries-private-b.localhost')]);
    const formA = await a.client.mutation(api.forms.save, { businessId: a.businessId, definition: privateDefinition });
    const otherFormA = await a.client.mutation(api.forms.save, { businessId: a.businessId, definition: { ...privateDefinition, title: 'A different form' } });
    const formB = await b.client.mutation(api.forms.save, { businessId: b.businessId, definition: { ...privateDefinition, title: 'B private review inquiry' } });
    await Promise.all([a.client.mutation(api.sites.publish, { businessId: a.businessId }), b.client.mutation(api.sites.publish, { businessId: b.businessId })]);
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const scopeA = { businessId: a.businessId, hostname: a.hostname }, scopeB = { businessId: b.businessId, hostname: b.hostname };
    const inputA = { ...scopeA, formId: formA, revision: 1, answers: [{ fieldId: 'message', value: 'Confidential response for A' }] };
    const inputB = { ...scopeB, formId: formB, revision: 1, answers: [{ fieldId: 'message', value: 'Confidential response for B' }] };
    await Promise.all([anonymous.mutation(api.forms.submit, inputA), anonymous.mutation(api.forms.submit, inputB)]);
    const [subA, subB] = await Promise.all([
      a.client.query(api.forms.listSubmissions, { businessId: a.businessId, formId: formA, paginationOpts }).then(result => result.page[0].submissionId),
      b.client.query(api.forms.listSubmissions, { businessId: b.businessId, formId: formB, paginationOpts }).then(result => result.page[0].submissionId),
    ]);
    for (const context of [{ ...scopeA, hostname: b.hostname }, { ...scopeB, hostname: a.hostname }]) {
      expect(await anonymous.query(api.forms.published, context)).toEqual([]);
    }
    await expect(anonymous.mutation(api.forms.submit, { ...inputA, hostname: b.hostname })).rejects.toThrow(/unavailable/);
    await expect(anonymous.mutation(api.forms.submit, { ...inputA, formId: formB })).rejects.toThrow(/unavailable/);
    await expect(anonymous.mutation(api.forms.submit, { ...inputB, formId: formA })).rejects.toThrow(/unavailable/);
    await signIn(outsiderPage, 'outsider');
    const outsider = await directClient(outsiderPage);
    async function denied(client: ConvexHttpClient, businessId: Id<'businesses'>, formId: Id<'inquiryForms'>, submissionId: Id<'inquirySubmissions'>) {
      await expect(client.query(api.forms.list, { businessId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.forms.get, { businessId, formId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.forms.save, { businessId, definition: privateDefinition })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.forms.save, { businessId, formId, expectedRevision: 1, definition: privateDefinition })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.forms.listSubmissions, { businessId, formId, paginationOpts })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.forms.getSubmission, { businessId, formId, submissionId })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    await denied(a.client, b.businessId, formB, subB);
    await denied(b.client, a.businessId, formA, subA);
    await denied(anonymous, a.businessId, formA, subA);
    await denied(outsider, a.businessId, formA, subA);
    await expect(a.client.query(api.forms.get, { businessId: a.businessId, formId: formB })).rejects.toThrow(/Form unavailable/);
    await expect(a.client.mutation(api.forms.save, { businessId: a.businessId, formId: formB, expectedRevision: 1, definition: privateDefinition })).rejects.toThrow(/Form unavailable/);
    await expect(a.client.query(api.forms.listSubmissions, { businessId: a.businessId, formId: formB, paginationOpts })).rejects.toThrow(/Form unavailable/);
    await expect(a.client.query(api.forms.getSubmission, { businessId: a.businessId, formId: formB, submissionId: subB })).rejects.toThrow(/Form unavailable/);
    await expect(a.client.query(api.forms.getSubmission, { businessId: a.businessId, formId: formA, submissionId: subB })).rejects.toThrow(/Submission unavailable/);
    await expect(a.client.query(api.forms.getSubmission, { businessId: a.businessId, formId: otherFormA, submissionId: subA })).rejects.toThrow(/Submission unavailable/);
    for (const path of [`/dashboard/${b.businessId}/forms/${formB}/submissions/${subB}`, `/dashboard/${a.businessId}/forms/${formA}/submissions/${subB}`]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
      await expect(page.getByText('Confidential response for B', { exact: true })).toHaveCount(0);
    }
    await page.goto(`/dashboard/${a.businessId}/forms/${formA}/submissions/${subA}`);
    await expect(page.getByText('Confidential response for A', { exact: true })).toBeVisible();
    await ownerAccess(a, false);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
    await expect(page.getByText('Confidential response for A', { exact: true })).toHaveCount(0);
    await denied(a.client, a.businessId, formA, subA);
    expect((await b.client.query(api.forms.getSubmission, { businessId: b.businessId, formId: formB, submissionId: subB })).answers).toEqual([{ fieldId: 'message', value: 'Confidential response for B' }]);
  } finally { await contextB.close(); await unrelated.close(); }
});

test('only published approved capabilities accept inquiries and a private response destination survives sign-in', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const owner = await prepare(page, 'a', 'inquiries-capabilities.localhost');
  const formId = await owner.client.mutation(api.forms.save, { businessId: owner.businessId, definition: privateDefinition });
  await owner.client.mutation(api.sites.publish, { businessId: owner.businessId });
  const visitorContext = await browser.newContext();
  try {
    const visitor = await visitorContext.newPage();
    await visitor.goto(`http://${owner.hostname}:3000`);
    await expect(visitor.getByRole('form', { name: privateDefinition.title, exact: true })).toBeVisible();
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const request = { businessId: owner.businessId, hostname: owner.hostname, formId, revision: 1, answers: [{ fieldId: 'message', value: 'Keep this for private review' }] };
    await owner.client.mutation(api.capabilities.save, { businessId: owner.businessId, capabilities: { commerce: true, appointments: true, forms: false } });
    await expect(owner.client.mutation(api.sites.publish, { businessId: owner.businessId })).rejects.toThrow(/Preview and approve/);
    await anonymous.mutation(api.forms.submit, request);
    await expect(visitor.getByRole('form', { name: privateDefinition.title, exact: true })).toBeVisible();
    await page.goto(`/dashboard/${owner.businessId}`);
    const capabilities = page.getByRole('region', { name: 'Business capabilities', exact: true });
    await capabilities.getByRole('button', { name: 'Preview capability draft', exact: true }).click();
    await capabilities.getByRole('button', { name: 'Approve capability draft', exact: true }).click();
    await expect(capabilities.getByText('Capability draft approved. Publish your website to make it public.', { exact: true })).toBeVisible();
    await publish(page, owner.businessId);
    await expect(visitor.getByRole('form', { name: privateDefinition.title, exact: true })).toHaveCount(0);
    await expect(visitor.getByText('Products and services from our shop.', { exact: true })).toBeVisible();
    await expect(visitor.getByText('Call us for a confirmed appointment.', { exact: true })).toBeVisible();
    expect(await anonymous.query(api.forms.published, { businessId: owner.businessId, hostname: owner.hostname })).toEqual([]);
    await expect(anonymous.mutation(api.forms.submit, request)).rejects.toThrow(/unavailable/);
    await page.getByRole('link', { name: 'Inquiry forms', exact: true }).first().click();
    await page.getByRole('link', { name: privateDefinition.title, exact: true }).click();
    await page.getByRole('link', { name: 'Review submission', exact: true }).click();
    await expect(page.getByText('Keep this for private review', { exact: true })).toBeVisible();
    const destination = new URL(page.url()).pathname;
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL('/sign-in');
    await page.goto(destination);
    await expect(page).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(destination)}`);
    const { clerk } = await import('@clerk/testing/playwright');
    await clerk.signIn({ page, emailAddress: owner.email });
    await expect(page).toHaveURL(destination);
    await expect(page.getByText('Keep this for private review', { exact: true })).toBeVisible();
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(`${destination}/extra`)}`);
    await expect(page).toHaveURL('/dashboard');
  } finally { await visitorContext.close(); }
});

test('an owner can load older private submissions beyond the first page', async ({ page }) => {
  test.setTimeout(90_000);
  const owner = await prepare(page, 'b', 'inquiries-pagination.localhost');
  const formId = await owner.client.mutation(api.forms.save, { businessId: owner.businessId, definition: privateDefinition });
  await owner.client.mutation(api.sites.publish, { businessId: owner.businessId });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: owner.hostname };
  const live = (await anonymous.query(api.forms.published, context))[0];
  const input = { ...context, formId, revision: live.revision };
  await anonymous.mutation(api.forms.submit, { ...input, answers: [{ fieldId: 'message', value: 'Earliest private inquiry' }] });
  await Promise.all(Array.from({ length: 21 }, (_, index) => anonymous.mutation(api.forms.submit, { ...input, answers: [{ fieldId: 'message', value: `Later inquiry ${index + 1}` }] })));
  await page.goto(`/dashboard/${owner.businessId}/forms/${formId}`);
  await expect(page.getByRole('link', { name: 'Review submission', exact: true })).toHaveCount(20);
  await page.getByRole('button', { name: 'Load more submissions', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Review submission', exact: true })).toHaveCount(22);
  await page.getByRole('link', { name: 'Review submission', exact: true }).last().click();
  await expect(page.getByText('Earliest private inquiry', { exact: true })).toBeVisible();
});
