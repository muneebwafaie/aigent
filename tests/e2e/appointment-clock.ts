import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';

// This adapter is written only inside the wrapper's disposable deployment.
// Production exports appointmentNow() using the actual server clock, never this query.
export async function setAppointmentClock(instant: string) {
  const project = process.env.CONVEX_E2E_PROJECT;
  const url = process.env.CONVEX_E2E_URL;
  if (!project?.startsWith('/tmp/aigent-e2e-') || !url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname) || !Number.isFinite(Date.parse(instant))) throw new Error('Clock control requires an isolated loopback appointment fixture.');
  await writeFile(join(project, 'convex/lib/appointmentClock.ts'), `import { query } from '../_generated/server';\nexport function appointmentNow() { return Date.parse(${JSON.stringify(instant)}); }\nexport const controlledNow = query({ args: {}, handler: () => appointmentNow() });\n`);
  const fixture = new ConvexHttpClient(url);
  const controlledNow = makeFunctionReference<'query', Record<string, never>, number>('lib/appointmentClock:controlledNow');
  await expect.poll(async () => { try { return await fixture.query(controlledNow, {}); } catch { return null; } }, { timeout: 20_000, message: 'Disposable appointment clock did not synchronize.' }).toBe(Date.parse(instant));
}
