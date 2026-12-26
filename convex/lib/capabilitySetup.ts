import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';
import { noCapabilities, type Capabilities } from './capabilities';

export function capabilitySetup(ctx: QueryCtx, businessId: Id<'businesses'>) {
  return ctx.db.query('capabilitySetups').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
}

export async function saveCapabilityDraft(ctx: MutationCtx, businessId: Id<'businesses'>, capabilities: Capabilities, source: 'owner' | 'operator', note = '', skipped = false) {
  const setup = await capabilitySetup(ctx, businessId);
  const revision = (setup?.revision ?? 0) + 1;
  const changes = {
    draft: skipped ? noCapabilities : capabilities, skipped, revision, source, note,
    previewedRevision: undefined,
    // Skipping explicitly discards all capability choices, including any support proposal.
    approvedRevision: skipped ? revision : undefined,
  };
  if (setup) await ctx.db.patch('capabilitySetups', setup._id, changes);
  else await ctx.db.insert('capabilitySetups', { businessId, ...changes });
  return revision;
}

// Called inside the owner-authorized website publication transaction. A failed site
// validation rolls back this snapshot too; support preparation never calls it.
export async function publishCapabilityDraft(ctx: MutationCtx, businessId: Id<'businesses'>) {
  const setup = await capabilitySetup(ctx, businessId);
  if (!setup) return;
  if (setup.approvedRevision !== setup.revision) throw new ConvexError('Preview and approve the current capability draft before publishing.');
  await ctx.db.patch('capabilitySetups', setup._id, { published: setup.draft });
}
