'use node';

import { randomBytes, createHash } from 'node:crypto';
import { ConvexError, v } from 'convex/values';
import { action } from './_generated/server';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { requestArgs } from './lib/orderSchema';

// The appointment pattern: 256-bit secure random secret, only SHA-256 at rest.
// Preparing a retry secret creates no order, summary, reference or commitment.
export const prepare = action({ args: {}, handler: async (): Promise<string> => randomBytes(32).toString('hex') });
export const submit = action({
  args: { ...requestArgs, token: v.string() },
  handler: async (ctx, { token, ...args }): Promise<{ orderId: Id<'orders'> }> => {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new ConvexError('Prepare a new pickup request and try again.');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    return ctx.runMutation(internal.orders.saveRequest, { ...args, tokenHash });
  },
});
export const reissue = action({
  args: { businessId: v.id('businesses'), orderId: v.id('orders') },
  handler: async (ctx, args): Promise<{ orderId: Id<'orders'>; token: string }> => {
    const token = randomBytes(32).toString('hex'), tokenHash = createHash('sha256').update(token).digest('hex');
    await ctx.runMutation(internal.orders.replaceLink, { ...args, tokenHash });
    return { orderId: args.orderId, token };
  },
});
