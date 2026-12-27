import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { contentValidator } from './lib/siteContent';
import { capabilitiesValidator } from './lib/capabilities';
import { productDraftValidator, publishedProductValidator } from './lib/productContent';
import { onlineStockBalances, onlineStockMovements } from './lib/onlineStockSchema';
import { inquiryForms, inquirySubmissions } from './lib/inquiryFormSchema';
import { assortmentImports, assortmentProductKeys, assortmentVariantKeys } from './lib/assortmentImportSchema';

import { customerAssociations, customerAssociationChanges } from './lib/customerHistorySchema';
import { orderReturnActions, orderRefundApprovals, orderRefundApprovalUsage, orderMoneyReviews } from './lib/orderReturnSchema';
import { orderRefunds } from './lib/orderRefundSchema';
import { orders, orderSettings, orderReceipts } from './lib/orderSchema';
import { orderDeliveryQuotes, orderDeliveryAgreements } from './lib/orderDelivery';

import { settingsFields, serviceValidator } from './lib/appointmentRules';
import { appointmentConflictReviews, bookingPolicyValidator } from './lib/appointmentConflictSchema';
import { blockFields } from './lib/appointmentBlocks';

export default defineSchema({
  customerAssociations, customerAssociationChanges,
  analyticsSettings: defineTable({ businessId: v.id('businesses'), enabled: v.boolean(), region: v.union(v.literal('us'), v.literal('eu')), projectToken: v.string() }).index('by_business', ['businessId']),
  analyticsDays: defineTable({ businessId: v.id('businesses'), day: v.number(), visitIds: v.array(v.string()), capped: v.boolean() }).index('by_business_day', ['businessId', 'day']),
  assortmentImports, assortmentProductKeys, assortmentVariantKeys,
  onlineStockBalances, onlineStockMovements,
  appointmentConflictReviews,
  appointmentReschedules: defineTable({
    businessId: v.id('businesses'), appointmentId: v.id('appointments'),
    fromStartsAt: v.number(), startsAt: v.number(), changedAt: v.number(),
    actor: v.union(v.literal('owner'), v.literal('visitor')),
  }).index('activity_changedAt', ['businessId', 'changedAt']).index('by_business', ['businessId']).index('by_appointment', ['businessId', 'appointmentId']),
  orders, orderSettings, orderReceipts, orderRefunds, orderReturnActions, orderRefundApprovals, orderRefundApprovalUsage, orderMoneyReviews,
  orderDeliveryQuotes, orderDeliveryAgreements,
  inquiryForms, inquirySubmissions,
  products: defineTable({
    businessId: v.id('businesses'), matchingName: v.optional(v.string()), draft: productDraftValidator,
    revision: v.number(), reviewedRevision: v.optional(v.number()), updatedAt: v.number(),
    isPublished: v.boolean(), published: v.optional(publishedProductValidator), publishedRevision: v.optional(v.number()),
  }).index('by_business_name', ['businessId', 'matchingName']).index('by_business', ['businessId']).index('by_business_published', ['businessId', 'isPublished']),
  productPhotoReferences: defineTable({
    businessId: v.id('businesses'), productId: v.id('products'), mediaId: v.id('media'),
  }).index('by_product', ['productId']).index('by_business_media', ['businessId', 'mediaId']),
  productVariants: defineTable({
    businessId: v.id('businesses'), productId: v.id('products'),
    size: v.string(), color: v.string(), matchingOptions: v.optional(v.string()), priceOverridePaise: v.optional(v.number()),
  }).index('by_product', ['productId']).index('by_product_options', ['productId', 'matchingOptions']).index('by_business_options', ['businessId', 'matchingOptions']),
  appointmentSettings: defineTable({ businessId: v.id('businesses'), model: v.union(v.literal('capacity'), v.literal('staff')), ...settingsFields }).index('by_business', ['businessId']),
  appointmentAvailability: defineTable(blockFields).index('by_business', ['businessId']),
  appointmentStaff: defineTable({ businessId: v.id('businesses'), name: v.string(), active: v.boolean(),
    hours: v.array(v.object({ closed: v.boolean(), open: v.number(), close: v.number() })), serviceIds: v.array(v.id('appointmentServices')) })
    .index('by_business', ['businessId']).index('by_active', ['businessId', 'active']),
  appointmentServices: defineTable({ businessId: v.id('businesses'), draft: serviceValidator, published: v.optional(serviceValidator), isPublished: v.boolean() })
    .index('by_business', ['businessId']).index('by_publication', ['businessId', 'isPublished']),
  appointments: defineTable({
    businessId: v.id('businesses'), serviceId: v.id('appointmentServices'),
    schedulingModel: v.optional(v.union(v.literal('capacity'), v.literal('staff'))), staffId: v.optional(v.id('appointmentStaff')), staffName: v.optional(v.string()), source: v.union(v.literal('website'), v.literal('phone'), v.literal('walk-in')), status: v.union(v.literal('confirmed'), v.literal('cancelled'), v.literal('completed'), v.literal('no-show')),
    attendanceRecordedAt: v.optional(v.number()), attendanceRecordedBy: v.optional(v.id('identities')),
    changeVersion: v.optional(v.number()), cancelledAt: v.optional(v.number()), changedBy: v.optional(v.union(v.literal('visitor'), v.literal('owner'))),
    businessName: v.string(), businessContact: v.string(), serviceName: v.string(), serviceDescription: v.string(),
    durationMinutes: v.number(), afterBufferMinutes: v.number(), pricePaise: v.number(), timeZone: v.string(),
    startsAt: v.number(), serviceEndsAt: v.number(), protectedEndsAt: v.number(),
    visitorName: v.optional(v.string()), phone: v.optional(v.string()), confirmedAt: v.number(), tokenHash: v.optional(v.string()),
    bookingPolicy: v.optional(bookingPolicyValidator),
  }).index('activity_confirmedAt', ['businessId', 'confirmedAt']).index('activity_cancelledAt', ['businessId', 'cancelledAt']).index('activity_attendanceRecordedAt', ['businessId', 'attendanceRecordedAt']).index('by_business_status', ['businessId', 'status']).index('by_business_status_start', ['businessId', 'status', 'startsAt']).index('by_business', ['businessId']).index('by_business_start', ['businessId', 'startsAt']).index('by_business_source', ['businessId', 'source']),
  appointmentMoney: defineTable({
    businessId: v.id('businesses'), appointmentId: v.id('appointments'), kind: v.union(v.literal('receipt'), v.literal('refund')),
    receiptId: v.optional(v.id('appointmentMoney')), ownerApproved: v.optional(v.literal(true)),
    requestKey: v.string(), amountPaise: v.number(), currency: v.literal('INR'),
    method: v.union(v.literal('cash'), v.literal('upi'), v.literal('other')), note: v.string(),
    recordedAt: v.number(), recordedBy: v.id('identities'),
    source: v.union(v.literal('website'), v.literal('phone'), v.literal('walk-in')),
    serviceId: v.id('appointmentServices'), serviceName: v.string(), staffId: v.optional(v.id('appointmentStaff')), staffName: v.optional(v.string()),
  }).index('by_appointment_kind', ['appointmentId', 'kind']).index('by_business_request', ['businessId', 'requestKey']).index('by_business_recorded', ['businessId', 'recordedAt']),
  media: defineTable({
    businessId: v.id('businesses'), storageId: v.id('_storage'), contentType: v.string(), size: v.number(),
  }).index('by_business', ['businessId']),
  capabilitySetups: defineTable({
    businessId: v.id('businesses'), draft: capabilitiesValidator,
    skipped: v.boolean(), revision: v.number(),
    source: v.union(v.literal('owner'), v.literal('operator')), note: v.string(),
    previewedRevision: v.optional(v.number()), approvedRevision: v.optional(v.number()),
    published: v.optional(capabilitiesValidator),
  }).index('by_business', ['businessId']),
  customerImportKeys: defineTable({
    businessId: v.id('businesses'), externalId: v.string(), customerId: v.id('customers'),
  }).index('by_business_reference', ['businessId', 'externalId']),
  customerImports: defineTable({
    businessId: v.id('businesses'), csv: v.string(),
    rows: v.array(v.object({
      row: v.number(), externalId: v.string(), name: v.string(), phone: v.string(), email: v.string(), notes: v.string(),
      kind: v.union(v.literal('addition'), v.literal('match'), v.literal('ambiguous'), v.literal('invalid')),
      reason: v.string(), candidates: v.array(v.id('customers')), fixed: v.boolean(),
    })),
    revision: v.number(), result: v.optional(v.object({ added: v.number(), updated: v.number(), skipped: v.number() })),
  }),
  customers: defineTable({
    businessId: v.id('businesses'), name: v.string(), phone: v.string(),
    email: v.string(), notes: v.string(), updatedAt: v.number(), searchText: v.string(),
  }).index('by_business', ['businessId'])
    .searchIndex('search_details', { searchField: 'searchText', filterFields: ['businessId'] }),
  businesses: defineTable({
    provisioningKey: v.string(), name: v.string(), tier: v.literal('basic'),
    pilotStatus: v.union(v.literal('active'), v.literal('paused')),
    timeZone: v.string(), currency: v.literal('INR'), customerRevision: v.optional(v.number()),
  }).index('by_provisioning_key', ['provisioningKey']),
  identities: defineTable({ issuer: v.string(), subject: v.string() })
    .index('by_provider', ['issuer', 'subject']),
  memberships: defineTable({
    businessId: v.id('businesses'), identityId: v.id('identities'),
    role: v.literal('owner'), active: v.boolean(),
  }).index('by_identity', ['identityId']).index('by_business_identity', ['businessId', 'identityId']),
  websites: defineTable({
    businessId: v.id('businesses'),
    draft: contentValidator,
    published: v.optional(contentValidator),
    publishedAt: v.optional(v.number()),
  }).index('by_business', ['businessId']),
  hostnames: defineTable({
    hostname: v.string(), businessId: v.id('businesses'), kind: v.literal('platform'),
  }).index('by_hostname', ['hostname']).index('by_business', ['businessId']),
});
