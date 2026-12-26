'use node';

import { randomBytes, createHash } from 'node:crypto';
import { action } from './_generated/server';
import { internal } from './_generated/api';
import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { bookingArgs } from './lib/appointmentRules';

function secret() {
  const token = randomBytes(32).toString('hex');
  return { token, tokenHash: createHash('sha256').update(token).digest('hex') };
}
export const book = action({
  args: bookingArgs,
  handler: async (ctx, args): Promise<{ appointmentId: Id<'appointments'>; token: string }> => {
    const { token, tokenHash } = secret();
    const appointmentId = await ctx.runMutation(internal.appointments.reserve, { ...args, tokenHash });
    return { appointmentId, token };
  },
});
export const reissue = action({
  args: { businessId: v.id('businesses'), appointmentId: v.id('appointments') },
  handler: async (ctx, args): Promise<{ appointmentId: Id<'appointments'>; token: string }> => {
    const { token, tokenHash } = secret();
    await ctx.runMutation(internal.appointments.replaceLink, { ...args, tokenHash });
    return { appointmentId: args.appointmentId, token };
  },
});
