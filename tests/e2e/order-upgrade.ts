import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { expect } from '@playwright/test';
import { makeFunctionReference } from 'convex/server';
import type { ConvexHttpClient } from 'convex/browser';

// Exercise an actual software upgrade through the old and new public APIs on
// the disposable backend. No database fabrication or production compatibility
// endpoint; the generation query is installed only into the temporary fixture.
export async function orderGeneration(client: ConvexHttpClient, generation: 'legacy' | 'current') {
  const fixture = process.env.CONVEX_E2E_PROJECT;
  if (!fixture?.startsWith('/tmp/aigent-e2e-')) throw new Error('Order upgrades require the disposable deployment.');
  for (const file of ['orders.ts', 'orderAdjustments.ts']) {
    let source = generation === 'current' ? await readFile(resolve('convex', file), 'utf8')
      : (await promisify(execFile)('git', ['show', `cd731582bb579a1f60ca8d23f876abad1af668a6:convex/${file}`])).stdout;
    // The old restock implementation used a full-order helper signature. This
    // fixture never invokes that old restock, but keeps the old API typeable.
    if (generation === 'legacy' && file === 'orderAdjustments.ts') source = source.replace('restockReturnedOrderStock(ctx, order)', "restockReturnedOrderStock(ctx, order, order.items.map(item => ({ variantId: item.variantId, quantity: item.quantity })), 'legacy-full')");
    if (file === 'orderAdjustments.ts') source += `\nexport const fixtureGeneration = query({ args: {}, handler: () => ${JSON.stringify(generation)} });\n`;
    await writeFile(join(fixture, 'convex', file), source);
  }
  const query = makeFunctionReference<'query', Record<string, never>, string>('orderAdjustments:fixtureGeneration');
  await expect.poll(async () => { try { return await client.query(query, {}); } catch { return null; } }, { timeout: 20_000 }).toBe(generation);
}
