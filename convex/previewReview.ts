import { internalMutation, env } from './_generated/server';
import { ConvexError, v } from 'convex/values';

// Operator-only cleanup for this preview's synthetic smoke businesses. The
// browser cannot provision/delete businesses. Refuse real data or another backend.
export const cleanSmokeBusiness = internalMutation({
  args: { businessId: v.id('businesses'), provisioningKey: v.string() },
  handler: async (ctx, { businessId, provisioningKey }) => {
    if (env.CONVEX_CLOUD_URL !== 'https://strong-orca-807.convex.cloud' || env.PLATFORM_HOSTNAME_SUFFIX !== 'preview-storefront.invalid') {
      throw new ConvexError('Smoke cleanup is restricted to the isolated review backend.');
    }
    if (!/^hosted-review-smoke-[a-f0-9-]{36}-[ab]$/.test(provisioningKey)) throw new ConvexError('Not a smoke fixture.');
    const business = await ctx.db.get(businessId);
    if (!business || business.provisioningKey !== provisioningKey) throw new ConvexError('Smoke fixture identity mismatch.');
    const customers = await ctx.db.query('customers').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const associations = await ctx.db.query('customerAssociations').withIndex('by_customer_created', q => q.eq('businessId', businessId)).first();
    const associationChanges = await ctx.db.query('customerAssociationChanges').withIndex('by_business_request', q => q.eq('businessId', businessId)).first();
    const products = await ctx.db.query('products').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const orders = await ctx.db.query('orders').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const orderSettings = await ctx.db.query('orderSettings').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const orderRefunds = await ctx.db.query('orderRefunds').withIndex('by_business_recorded', q => q.eq('businessId', businessId)).first();
    const orderReceipts = await ctx.db.query('orderReceipts').withIndex('by_business_operation', q => q.eq('businessId', businessId)).first();
    const deliveryQuotes = await ctx.db.query('orderDeliveryQuotes').withIndex('by_business_operation', q => q.eq('businessId', businessId)).first();
    const deliveryAgreements = await ctx.db.query('orderDeliveryAgreements').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const appointmentMoney = await ctx.db.query('appointmentMoney').withIndex('by_business_recorded', q => q.eq('businessId', businessId)).first();
    const appointments = await ctx.db.query('appointments').withIndex('by_business_start', q => q.eq('businessId', businessId)).first();
    const staff = await ctx.db.query('appointmentStaff').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const services = await ctx.db.query('appointmentServices').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const appointmentSettings = await ctx.db.query('appointmentSettings').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const availability = await ctx.db.query('appointmentAvailability').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const media = await ctx.db.query('media').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const imports = await ctx.db.query('customerImports').filter(q => q.eq(q.field('businessId'), businessId)).first();
    const importKeys = await ctx.db.query('customerImportKeys').withIndex('by_business_reference', q => q.eq('businessId', businessId)).first();
    const assortment = await ctx.db.query('assortmentImports').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const assortmentProducts = await ctx.db.query('assortmentProductKeys').withIndex('by_business_key', q => q.eq('businessId', businessId)).first();
    const assortmentVariants = await ctx.db.query('assortmentVariantKeys').withIndex('by_business_key', q => q.eq('businessId', businessId)).first();
    const forms = await ctx.db.query('inquiryForms').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const submissions = await ctx.db.query('inquirySubmissions').withIndex('by_business_form', q => q.eq('businessId', businessId)).first();
    const analytics = await ctx.db.query('analyticsDays').withIndex('by_business_day', q => q.eq('businessId', businessId)).first();
    const analyticsSettings = await ctx.db.query('analyticsSettings').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    if (deliveryQuotes || deliveryAgreements || associations || associationChanges || analyticsSettings || analytics || orderRefunds || orders || orderSettings || orderReceipts || customers || products || staff || appointmentMoney || appointments || services || appointmentSettings || availability || media || imports || importKeys || assortment || assortmentProducts || assortmentVariants || forms || submissions) throw new ConvexError('Fixture contains unexpected data; review it before deletion.');
    for (const table of ['websites', 'hostnames', 'capabilitySetups'] as const) {
      for (const row of await ctx.db.query(table).withIndex('by_business', q => q.eq('businessId', businessId)).collect()) await ctx.db.delete(row._id);
    }
    const memberships = await ctx.db.query('memberships').withIndex('by_business_identity', q => q.eq('businessId', businessId)).collect();
    for (const member of memberships) {
      await ctx.db.delete(member._id);
      const other = await ctx.db.query('memberships').withIndex('by_identity', q => q.eq('identityId', member.identityId)).first();
      if (!other) await ctx.db.delete(member.identityId);
    }
    await ctx.db.delete(businessId);
  },
});
