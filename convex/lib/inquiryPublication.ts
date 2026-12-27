import type { MutationCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';

// Runs inside the owner-authorized website transaction, alongside capability approval.
export async function publishFormDrafts(ctx: MutationCtx, businessId: Id<'businesses'>) {
  const forms = await ctx.db.query('inquiryForms').withIndex('by_business', q => q.eq('businessId', businessId)).take(20);
  for (const form of forms) {
    if (form.publishedRevision !== form.revision) {
      await ctx.db.patch('inquiryForms', form._id, { published: form.draft, publishedRevision: form.revision });
    }
  }
}
