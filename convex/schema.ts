import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { capabilitiesValidator } from './lib/capabilities';
import { inquiryForms, inquirySubmissions } from './lib/inquiryFormSchema';

export default defineSchema({
  inquiryForms, inquirySubmissions,
  capabilitySetups: defineTable({
    businessId: v.id('businesses'), draft: capabilitiesValidator,
    skipped: v.boolean(), revision: v.number(),
    source: v.union(v.literal('owner'), v.literal('operator')), note: v.string(),
    previewedRevision: v.optional(v.number()), approvedRevision: v.optional(v.number()),
    published: v.optional(capabilitiesValidator),
  }).index('by_business', ['businessId']),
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
  websites: defineTable({
    businessId: v.id('businesses'),
    draft: v.object({ title: v.string(), description: v.string(), contact: v.string() }),
    published: v.optional(v.object({ title: v.string(), description: v.string(), contact: v.string() })),
    publishedAt: v.optional(v.number()),
  }).index('by_business', ['businessId']),
  hostnames: defineTable({
    hostname: v.string(), businessId: v.id('businesses'), kind: v.literal('platform'),
  }).index('by_hostname', ['hostname']).index('by_business', ['businessId']),
});
