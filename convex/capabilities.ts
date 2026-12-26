import { internalMutation, mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { requireOwner } from './lib/access';
import { capabilitiesValidator, noCapabilities } from './lib/capabilities';
import { capabilitySetup, saveCapabilityDraft } from './lib/capabilitySetup';

export const get = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    await requireOwner(ctx, businessId);
    const setup = await capabilitySetup(ctx, businessId);
    return {
      draft: setup?.draft ?? noCapabilities, skipped: setup?.skipped ?? false, revision: setup?.revision ?? 0,
      source: setup?.source ?? 'owner', note: setup?.note ?? '',
      approved: !setup || setup.approvedRevision === setup.revision,
      published: setup?.published ?? noCapabilities,
    };
  },
});

export const save = mutation({
  args: { businessId: v.id('businesses'), capabilities: capabilitiesValidator, skip: v.optional(v.boolean()) },
  handler: async (ctx, { businessId, capabilities, skip }) => {
    await requireOwner(ctx, businessId);
    return saveCapabilityDraft(ctx, businessId, capabilities, 'owner', '', !!skip);
  },
});

export const preview = mutation({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    await requireOwner(ctx, businessId);
    const setup = await capabilitySetup(ctx, businessId);
    if (!setup) throw new ConvexError('Save capabilities before previewing.');
    await ctx.db.patch('capabilitySetups', setup._id, { previewedRevision: setup.revision });
    return { revision: setup.revision, capabilities: setup.draft, note: setup.note };
  },
});

export const approve = mutation({
  args: { businessId: v.id('businesses'), revision: v.number() },
  handler: async (ctx, { businessId, revision }) => {
    await requireOwner(ctx, businessId);
    const setup = await capabilitySetup(ctx, businessId);
    if (!setup || setup.revision !== revision || setup.previewedRevision !== revision) throw new ConvexError('Preview the current capability draft before approving it.');
    await ctx.db.patch('capabilitySetups', setup._id, { approvedRevision: revision });
  },
});

// Deployment-operator CLI only. This neither creates membership nor grants publication rights.
export const prepareDraft = internalMutation({
  args: { businessId: v.id('businesses'), capabilities: capabilitiesValidator, note: v.optional(v.string()) },
  handler: async (ctx, { businessId, capabilities, note: input }) => {
    if (!await ctx.db.get('businesses', businessId)) throw new ConvexError('Business not found.');
    const note = (input ?? '').trim();
    if (note.length > 2000) throw new ConvexError('Use a support note up to 2,000 characters.');
    return saveCapabilityDraft(ctx, businessId, capabilities, 'operator', note);
  },
});
