import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { settingsFields, hoursValidator } from './appointmentRules';

export const bookingPolicyValidator = v.object({
  ...settingsFields, timeZone: v.string(), model: v.union(v.literal('capacity'), v.literal('staff')),
  staffHours: v.optional(hoursValidator),
});
export const conflictIssueValidator = v.object({
  kind: v.string(), severity: v.union(v.literal('review'), v.literal('resource')), message: v.string(),
});
export const retainedIntervalValidator = v.object({
  startsAt: v.number(), serviceEndsAt: v.number(), protectedEndsAt: v.number(), timeZone: v.string(),
  schedulingModel: v.optional(v.union(v.literal('capacity'), v.literal('staff'))),
  staffId: v.optional(v.id('appointmentStaff')), staffName: v.optional(v.string()),
});
export const appointmentConflictReviews = defineTable({
  businessId: v.id('businesses'), appointmentId: v.id('appointments'), reviewKey: v.string(),
  note: v.string(), acknowledgedAt: v.number(), acknowledgedBy: v.id('identities'),
  issues: v.array(conflictIssueValidator),
  retainedInterval: retainedIntervalValidator, currentPolicy: bookingPolicyValidator,
  resourceBlocks: v.optional(v.array(v.object({ start: v.number(), end: v.number() }))),
}).index('activity_acknowledgedAt', ['businessId', 'acknowledgedAt']).index('by_business', ['businessId']).index('by_appointment', ['businessId', 'appointmentId'])
  .index('by_review', ['businessId', 'appointmentId', 'reviewKey']);
