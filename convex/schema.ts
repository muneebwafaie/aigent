import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export default defineSchema({
  customers: defineTable({
    businessId: v.id('businesses'), name: v.string(), phone: v.string(),
    email: v.string(), notes: v.string(), updatedAt: v.number(), searchText: v.string(),
  }).index('by_business', ['businessId'])
    .searchIndex('search_details', { searchField: 'searchText', filterFields: ['businessId'] }),
  businesses: defineTable({
    provisioningKey: v.string(), name: v.string(), tier: v.literal('basic'),
    pilotStatus: v.union(v.literal('active'), v.literal('paused')),
    timeZone: v.string(), currency: v.literal('INR'),
  }).index('by_provisioning_key', ['provisioningKey']),
  identities: defineTable({ issuer: v.string(), subject: v.string() })
    .index('by_provider', ['issuer', 'subject']),
  memberships: defineTable({
    businessId: v.id('businesses'), identityId: v.id('identities'),
    role: v.literal('owner'), active: v.boolean(),
  }).index('by_identity', ['identityId']).index('by_business_identity', ['businessId', 'identityId']),
});
