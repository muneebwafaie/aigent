import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const historyRecordId = v.union(v.id('appointments'), v.id('orders'), v.id('inquirySubmissions'));
export const historyKind = v.union(v.literal('appointment'), v.literal('order'), v.literal('inquiry'));
export const customerAssociations = defineTable({
  businessId: v.id('businesses'), recordId: historyRecordId, kind: historyKind,
  customerId: v.union(v.id('customers'), v.null()), recordCreatedAt: v.number(), version: v.number(),
}).index('by_record', ['recordId']).index('by_customer_created', ['businessId', 'customerId', 'recordCreatedAt']);
export const customerAssociationChanges = defineTable({
  businessId: v.id('businesses'), recordId: historyRecordId, kind: historyKind,
  customerId: v.union(v.id('customers'), v.null()), expectedVersion: v.number(),
  requestKey: v.string(), version: v.number(), actorId: v.id('identities'), recordedAt: v.number(),
}).index('by_business_request', ['businessId', 'requestKey']);
