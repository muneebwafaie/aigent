import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { clerk } from '@clerk/testing/playwright';
import type { Page } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import target from '../clerk-development.json';
import type { Capabilities } from '../../convex/lib/capabilities';

type Identity = { id: string; email: string; businessId: string };
export async function identities(): Promise<Record<'a' | 'b' | 'outsider', Identity>> {
  if (!process.env.CLERK_E2E_IDENTITIES) throw new Error('Run npm run test:e2e for isolated test identities.');
  return JSON.parse(await readFile(process.env.CLERK_E2E_IDENTITIES, 'utf8'));
}

export async function signIn(page: Page, role: 'a' | 'b' | 'outsider') {
  const identity = (await identities())[role];
  await page.goto('/sign-in');
  await clerk.signIn({ page, emailAddress: identity.email });
  return identity;
}

export async function directClient(page: Page) {
  const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
  if (!token || !process.env.CONVEX_E2E_URL) throw new Error('No authenticated isolated Convex connection.');
  const client = new ConvexHttpClient(process.env.CONVEX_E2E_URL);
  client.setAuth(token);
  return client;
}

export async function ownerAccess(identity: Identity, active: boolean) {
  const project = process.env.CONVEX_E2E_PROJECT;
  if (!project?.startsWith('/tmp/aigent-e2e-')) throw new Error('Operator tests require the isolated fixture.');
  await promisify(execFile)(process.execPath, [resolve('node_modules/convex/bin/main.js'), 'run', 'operators:setOwnerAccess', JSON.stringify({ businessId: identity.businessId, issuer: target.issuer, subject: identity.id, active })], {
    cwd: project, env: { ...process.env, CONVEX_AGENT_MODE: 'anonymous', CONVEX_DEPLOYMENT: undefined, CONVEX_DEPLOY_KEY: undefined, CONVEX_SELF_HOSTED_URL: undefined, CONVEX_SELF_HOSTED_ADMIN_KEY: undefined, CONVEX_OVERRIDE_ACCESS_TOKEN: undefined },
  });
}

export async function prepareCapabilityDraft(businessId: string, capabilities: Capabilities, note: string) {
  const project = process.env.CONVEX_E2E_PROJECT;
  if (!project?.startsWith('/tmp/aigent-e2e-')) throw new Error('Operator tests require the isolated fixture.');
  await promisify(execFile)(process.execPath, [resolve('node_modules/convex/bin/main.js'), 'run', 'capabilities:prepareDraft', JSON.stringify({ businessId, capabilities, note })], {
    cwd: project, env: { ...process.env, CONVEX_AGENT_MODE: 'anonymous', CONVEX_DEPLOYMENT: undefined, CONVEX_DEPLOY_KEY: undefined, CONVEX_SELF_HOSTED_URL: undefined, CONVEX_SELF_HOSTED_ADMIN_KEY: undefined, CONVEX_OVERRIDE_ACCESS_TOKEN: undefined },
  });
}

export async function provisionCapabilityBusiness(owner: Identity) {
  const project = process.env.CONVEX_E2E_PROJECT;
  if (!project?.startsWith('/tmp/aigent-e2e-')) throw new Error('Operator tests require the isolated fixture.');
  const { stdout } = await promisify(execFile)(process.execPath, [resolve('node_modules/convex/bin/main.js'), 'run', 'operators:provision', JSON.stringify({ provisioningKey: `capabilities-${randomUUID()}`, name: 'Capability review fixture', issuer: target.issuer, subject: owner.id })], {
    cwd: project, env: { ...process.env, CONVEX_AGENT_MODE: 'anonymous', CONVEX_DEPLOYMENT: undefined, CONVEX_DEPLOY_KEY: undefined, CONVEX_SELF_HOSTED_URL: undefined, CONVEX_SELF_HOSTED_ADMIN_KEY: undefined, CONVEX_OVERRIDE_ACCESS_TOKEN: undefined },
  });
  return { ...owner, businessId: JSON.parse(stdout) as string };
}
