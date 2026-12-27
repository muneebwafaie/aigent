import './preview-logs.mjs';
import { chromium, expect as baseExpect } from '@playwright/test';
import { clerkSetup, setupClerkTestingToken } from '@clerk/testing/playwright';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile, cp, symlink, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { manifest, credentials, operator, root, vercelJson } from './preview-support.mjs';
import { recoveryDrill } from './recovery-preview.mjs';

const expect = baseExpect.configure({ timeout: 20000 });
const users = [], businesses = [];
let clerk, browser, fixture;
const pages = [];
let stage = 'deployment metadata';
try {
  if (process.argv.slice(2).some(arg => arg !== '--recovery') || process.argv.length > 3) throw new Error('Only the optional --recovery mode is supported.');
  const origin = manifest.vercel.ownerOrigin;
  if (!/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin ?? '') || manifest.convex.type !== 'dev') throw new Error('Deploy the isolated preview first.');
  const deployment = await vercelJson(`/v13/deployments/${manifest.vercel.deploymentId}`);
  if (deployment.projectId !== manifest.vercel.projectId || deployment.target === 'production' || deployment.readyState !== 'READY' || `https://${deployment.url}` !== origin) throw new Error('Expected the exact ready preview deployment.');
  stage = 'approved Clerk development instance';
  const keys = await credentials(); clerk = keys.clerk;
  process.env.CLERK_SECRET_KEY = keys.secretKey;
  process.env.CLERK_PUBLISHABLE_KEY = keys.publishableKey;
  stage = 'Clerk testing token';
  await clerkSetup({ dotenv: false, publishableKey: keys.publishableKey, secretKey: keys.secretKey });
  fixture = await mkdtemp(join(tmpdir(), 'aigent-preview-smoke-'));
  await cp(join(root, 'package.json'), join(fixture, 'package.json'));
  await symlink(join(root, 'node_modules'), join(fixture, 'node_modules'), 'dir');
  await mkdir(join(fixture, 'convex'));
  const run = randomUUID();
  for (const role of ['a', 'b']) {
    const email = `aigent-preview-${run}-${role}+clerk_test@example.com`;
    stage = 'synthetic Clerk identity creation';
    const user = await clerk.users.createUser({ emailAddress: [email], skipPasswordRequirement: true });
    users.push(user.id);
    const provisioningKey = `hosted-review-smoke-${run}-${role}`;
    stage = 'isolated operator business provisioning';
    const businessId = await operator('operators:provision', { provisioningKey, name: `Hosted review ${role}`, issuer: manifest.clerk.issuer, subject: user.id }, fixture);
    businesses.push({ businessId, provisioningKey, email, userId: user.id });
  }
  stage = 'browser startup';
  browser = await chromium.launch({ headless: true });
  for (const business of businesses) {
    stage = `HTTPS email-code login and authorized workspace ${pages.length + 1}`;
    const context = await browser.newContext({ baseURL: origin });
    const page = await context.newPage(); pages.push(page);
    stage = 'Clerk browser testing-token route';
    await setupClerkTestingToken({ page });
    stage = 'protected hosted workspace navigation';
    await page.goto(`/dashboard/${business.businessId}`);
    stage = 'rendered hosted email login form';
    await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
    await page.getByLabel('Email address', { exact: true }).fill(business.email);
    stage = 'hosted email code request';
    const codeSent = page.waitForResponse(response => response.url().includes('/prepare_first_factor') && response.request().method() === 'POST' && response.ok());
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await codeSent;
    stage = 'hosted email code submission';
    await page.getByRole('textbox', { name: /code/i }).fill('424242');
    stage = 'hosted exact-origin workspace return';
    await expect(page).toHaveURL(`${origin}/dashboard/${business.businessId}`, { timeout: 20000 });
    stage = 'Convex authenticated workspace readiness';
    await expect(page.getByLabel('Business name')).toBeVisible({ timeout: 20000 });
    const token = await page.evaluate(() => window.Clerk.session.getToken({ template: 'convex' }));
    const client = new ConvexHttpClient(manifest.convex.url, { logger: false }); client.setAuth(token);
    business.client = client;
  }
  stage = 'saved owner changes and direct backend business isolation';
  const [a, b] = businesses;
  await pages[0].getByLabel('Business name').fill('Hosted review persisted');
  await pages[0].getByRole('button', { name: 'Save business name' }).click();
  await expect(pages[0].getByRole('heading', { name: 'Hosted review persisted', exact: true })).toBeVisible();
  await pages[0].reload();
  await expect(pages[0].getByLabel('Business name')).toHaveValue('Hosted review persisted');
  for (const [owner, other] of [[a, b], [b, a]]) {
    await expect(owner.client.query(makeFunctionReference('workspaces:get'), { businessId: other.businessId })).rejects.toThrow(/unavailable to your account/);
    await expect(owner.client.mutation(makeFunctionReference('workspaces:rename'), { businessId: other.businessId, name: 'Forbidden' })).rejects.toThrow(/unavailable to your account/);
  }
  stage = 'new owner capability setup, preview and approval';
  const setup = pages[0].getByRole('region', { name: 'Business capabilities', exact: true });
  await setup.getByRole('checkbox', { name: 'Inquiry forms', exact: true }).check();
  await setup.getByRole('button', { name: 'Save capabilities', exact: true }).click();
  await expect(setup.getByText('Capabilities saved as a draft. Your live website has not changed.', { exact: true })).toBeVisible();
  await pages[0].reload();
  await expect(setup.getByRole('checkbox', { name: 'Inquiry forms', exact: true })).toBeChecked();
  const pending = await a.client.query(makeFunctionReference('capabilities:get'), { businessId: a.businessId });
  await expect(a.client.mutation(makeFunctionReference('capabilities:approve'), { businessId: a.businessId, revision: pending.revision })).rejects.toThrow(/Preview the current capability draft/);
  await setup.getByRole('button', { name: 'Preview capability draft', exact: true }).click();
  await setup.getByRole('button', { name: 'Approve capability draft', exact: true }).click();
  await expect(setup.getByText('Capability draft approved. Publish your website to make it public.', { exact: true })).toBeVisible();
  stage = 'owner publication and published-only Convex projection';
  const website = pages[0].getByRole('region', { name: 'Website', exact: true });
  await website.getByLabel('Website template', { exact: true }).selectOption('studio');
  const hostname = `smoke-${run.slice(0, 8)}.${manifest.convex.hostnameSuffix}`;
  await website.getByLabel('Website hostname').fill(hostname);
  await website.getByRole('button', { name: 'Save website address' }).click();
  await expect(website.getByText('Website address saved.', { exact: true })).toBeVisible();
  await website.getByLabel('Website title').fill('Hosted review publication');
  await website.getByLabel('Website description').fill('Synthetic review content');
  await website.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
  await website.getByRole('button', { name: 'Publish website', exact: true }).click();
  await expect(website.getByText('Website published.', { exact: true })).toBeVisible();
  const publicClient = new ConvexHttpClient(manifest.convex.url, { logger: false });
  const snapshot = await publicClient.query(makeFunctionReference('sites:resolveHostname'), { hostname });
  expect(snapshot.title).toBe('Hosted review publication');
  expect(snapshot.design.templateId).toBe('studio');
  expect(snapshot.capabilities).toEqual({ commerce: false, appointments: false, forms: true });
  expect(snapshot).not.toHaveProperty('draft');
  await website.getByLabel('Website description').fill('Private next draft');
  await website.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
  expect((await publicClient.query(makeFunctionReference('sites:resolveHostname'), { hostname })).description).toBe('Synthetic review content');
  await expect(publicClient.query(makeFunctionReference('workspaces:get'), { businessId: a.businessId })).rejects.toThrow(/Sign in again/);
  stage = 'capability withdrawal remains private until approved publication';
  await setup.getByRole('checkbox', { name: 'Inquiry forms', exact: true }).uncheck();
  await setup.getByRole('button', { name: 'Save capabilities', exact: true }).click();
  await expect(setup.getByText('Capabilities saved as a draft. Your live website has not changed.', { exact: true })).toBeVisible();
  await expect(a.client.mutation(makeFunctionReference('sites:publish'), { businessId: a.businessId })).rejects.toThrow(/Preview and approve/);
  expect((await publicClient.query(makeFunctionReference('sites:resolveHostname'), { hostname })).capabilities.forms).toBe(true);
  stage = 'revoked owner loses hosted workspace and direct backend authority';
  await operator('operators:setOwnerAccess', { businessId: b.businessId, issuer: manifest.clerk.issuer, subject: b.userId, active: false }, fixture);
  await expect(pages[1].getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
  await expect(b.client.query(makeFunctionReference('workspaces:get'), { businessId: b.businessId })).rejects.toThrow(/unavailable to your account/);
  await operator('operators:setOwnerAccess', { businessId: b.businessId, issuer: manifest.clerk.issuer, subject: b.userId, active: true }, fixture);
  if (process.argv.includes('--recovery')) {
    stage = 'private export and isolated local recovery drill';
    manifest.recovery = await recoveryDrill({ business: a, foreign: b, page: pages[0], hostname });
  }
  stage = 'logout and exact-origin protected redirect';
  await pages[0].getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(pages[0]).toHaveURL(`${origin}/sign-in`);
  await pages[0].goto(`/dashboard/${a.businessId}`);
  await expect(pages[0]).toHaveURL(`${origin}/sign-in?returnTo=${encodeURIComponent(`/dashboard/${a.businessId}`)}`);
  console.log('PASS: hosted HTTPS email-code login, authorized workspace, persistence, concurrent owner isolation, capability preview/approval and publication gate, Studio template, private drafts, revoked access and sign-out.');
  console.log('UNVERIFIED: tenant-host HTTPS storefront and hosted real Google OAuth/inbox delivery. No wildcard support is claimed.');
} catch {
  console.error(`Hosted smoke failed at: ${stage}. Details withheld to protect auth/session credentials.`);
  const lastPage = pages.at(-1);
  if (lastPage) {
    try {
      const state = await lastPage.evaluate(() => ({ path: location.pathname, headings: [...document.querySelectorAll('h1,h2')].map(node => node.textContent), clerkLoaded: !!window.Clerk?.loaded, authenticated: !!window.Clerk?.session, codeErrorVisible: !!document.querySelector('.cl-formFieldErrorText'), alertCount: document.querySelectorAll('[role=alert]').length }));
      console.error('Non-secret browser state:', JSON.stringify(state));
    } catch { /* The browser may already be closed. */ }
  }
  process.exitCode = 1;
}
finally {
  try {
    if (browser) for (const context of browser.contexts()) await context.unrouteAll({ behavior: 'wait' });
  } catch { console.error('Browser route cleanup failed; details withheld.'); process.exitCode = 1; }
  try { await browser?.close(); }
  catch { console.error('Browser shutdown failed; details withheld.'); process.exitCode = 1; }
  for (const business of businesses) {
    try { await operator('previewReview:cleanSmokeBusiness', { businessId: business.businessId, provisioningKey: business.provisioningKey }, fixture); }
    catch { console.error(`Cleanup required for synthetic business ${business.businessId} (${business.provisioningKey}) in ${manifest.convex.deployment}.`); process.exitCode = 1; }
  }
  if (clerk) for (const userId of users) {
    try { await clerk.users.deleteUser(userId); }
    catch { console.error(`Cleanup required for development Clerk user ${userId}.`); process.exitCode = 1; }
  }
  if (fixture) await rm(fixture, { recursive: true, force: true });
}

if (!process.exitCode) {
  manifest.status = 'owner-smoke-passed';
  manifest.smokeCheckedAt = new Date().toISOString();
  manifest.smoke = { ownerLogin: 'development-email-code-passed', authorizedWorkspace: 'passed', persistedEdits: 'passed', concurrentBusinessIsolation: 'passed', publicationProjection: 'passed', privateDrafts: 'passed', logout: 'passed', fixtureCleanup: 'passed', tenantHttpsStorefront: 'unverified', hostedGoogleAndInboxDelivery: 'unverified' };
  manifest.smoke.newOwnerCapabilities = 'persisted-preview-approval-and-publication-gate-passed';
  manifest.smoke.template = 'studio-passed';
  manifest.smoke.revokedAccess = 'hosted-ui-and-direct-backend-passed';
  await writeFile(join(root, 'deployment/preview.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}
