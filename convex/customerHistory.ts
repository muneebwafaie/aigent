import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { mutation, query, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { requireIdentity, requireOwner } from './lib/access';
import { historyKind, historyRecordId } from './lib/customerHistorySchema';
import { orderRefunds, refundTotals, returnStatus, returnQuantities } from './lib/orderReturns';
import { deliveryResolved } from './lib/orderDelivery';

const scope = { businessId: v.id('businesses'), customerId: v.id('customers') };
async function ownedCustomer(ctx: QueryCtx, businessId: Id<'businesses'>, customerId: Id<'customers'>) {
  await requireOwner(ctx, businessId);
  const customer = await ctx.db.get('customers', customerId);
  if (!customer || customer.businessId !== businessId) throw new ConvexError('Customer unavailable.');
  return customer;
}
type RecordId = Id<'appointments'> | Id<'orders'> | Id<'inquirySubmissions'>;
type Kind = 'appointment' | 'order' | 'inquiry';
async function ownedRecord(ctx: QueryCtx, businessId: Id<'businesses'>, recordId: RecordId, kind: Kind) {
  if (kind === 'appointment') {
    const id = ctx.db.normalizeId('appointments', recordId);
    const record = id && await ctx.db.get('appointments', id);
    if (record?.businessId === businessId) return { kind, record };
  } else if (kind === 'order') {
    const id = ctx.db.normalizeId('orders', recordId);
    const record = id && await ctx.db.get('orders', id);
    if (record?.businessId === businessId) return { kind, record };
  } else {
    const id = ctx.db.normalizeId('inquirySubmissions', recordId);
    const record = id && await ctx.db.get('inquirySubmissions', id);
    if (record?.businessId === businessId) {
      const form = await ctx.db.get('inquiryForms', record.formId);
      if (form?.businessId === businessId) return { kind, record };
    }
  }
  throw new ConvexError('Record unavailable in this business.');
}
async function association(ctx: QueryCtx, businessId: Id<'businesses'>, recordId: RecordId) {
  const link = await ctx.db.query('customerAssociations').withIndex('by_record', q => q.eq('recordId', recordId)).unique();
  if (link && link.businessId !== businessId) throw new ConvexError('Association unavailable.');
  if (link?.customerId) await ownedCustomer(ctx, businessId, link.customerId);
  return link;
}
type SourceRecord = Awaited<ReturnType<typeof ownedRecord>>;
type Money = { id: string; amountPaise: number; method: 'cash' | 'upi' | 'other'; recordedAt: number } | null;
async function project(ctx: QueryCtx, source: SourceRecord, includeDetails = true) {
  const { record } = source;
  const base = { recordId: record._id, kind: source.kind, createdAt: record._creationTime, deliveryPending: false };
  if (source.kind === 'inquiry') {
    const inquiry = source.record;
    return { ...base, title: inquiry.definition.title, person: 'Inquiry response', phone: '', source: 'website', status: 'Status: received',
      valuePaise: 0, uncollectedPaise: 0, collectedPaise: 0, refundedPaise: 0, netPaise: 0, refunds: [] as NonNullable<Money>[], refundsComplete: true, returnQuantities: [], receipt: null as Money, refund: null as Money,
      detail: inquiry.answers.map(answer => `${inquiry.definition.fields.find(field => field.id === answer.fieldId)?.label ?? answer.fieldId}: ${answer.value}`).join(' · '),
      href: `/dashboard/${inquiry.businessId}/forms/${inquiry.formId}/submissions/${inquiry._id}` };
  }
  if (source.kind === 'order') {
    const order = source.record;
    const receipt = await ctx.db.query('orderReceipts').withIndex('by_order', q => q.eq('orderId', order._id)).unique();
    if (receipt && (receipt.businessId !== order.businessId || receipt.orderId !== order._id || receipt.source !== order.source || receipt.currency !== order.currency)) throw new ConvexError('Money record unavailable.');
    const refunds = includeDetails ? await orderRefunds(ctx, order) : { ...await refundTotals(ctx, order), rows: [], complete: true }, refund = refunds.rows[0] ?? null;
    if (refund && (!receipt || refund.businessId !== order.businessId || refund.orderId !== order._id || refund.receiptId !== receipt._id || refund.source !== order.source || refund.currency !== order.currency)) throw new ConvexError('Refund receipt unavailable.');
    const collectedPaise = receipt?.amountPaise ?? 0, refundedPaise = refunds.refundedPaise;
    return { ...base, title: `Order P-${order._id}`, person: order.shopperName, phone: order.phone, source: order.source,
      status: `Acceptance: ${order.acceptanceStatus} · Fulfillment: ${order.fulfillmentStatus} · Payment: ${order.paymentStatus} · Cancellation: ${order.cancellationStatus ?? 'none'} · Return: ${returnStatus(order)}`,
      deliveryPending: !deliveryResolved(order),
      valuePaise: order.totalPaise, uncollectedPaise: !deliveryResolved(order) || receipt || order.acceptanceStatus === 'rejected' || order.cancellationStatus === 'confirmed' ? 0 : order.totalPaise,
      collectedPaise, refundedPaise, netPaise: collectedPaise - refundedPaise,
      refunds: refunds.rows.map(row => ({ id: row._id, amountPaise: row.amountPaise, method: row.method, recordedAt: row.recordedAt })), refundsComplete: refunds.complete, returnQuantities: returnQuantities(order),
      receipt: receipt ? { id: receipt._id, amountPaise: receipt.amountPaise, method: receipt.method, recordedAt: receipt.recordedAt } as Money : null, refund: refund ? { id: refund._id, amountPaise: refund.amountPaise, method: refund.method, recordedAt: refund.recordedAt } as Money : null,
      detail: order.items.map(item => `${item.name} · ${item.size} · ${item.color} × ${item.quantity}`).join('; '), href: `/dashboard/${order.businessId}/orders/${order._id}` };
  }
  const booking = source.record;
  const receipt = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', booking._id).eq('kind', 'receipt')).unique();
  const refund = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', booking._id).eq('kind', 'refund')).unique();
  for (const entry of [receipt, refund]) if (entry && (entry.businessId !== booking.businessId || entry.appointmentId !== booking._id || entry.source !== booking.source || entry.currency !== 'INR')) throw new ConvexError('Money record unavailable.');
  if (refund && (!receipt || refund.receiptId !== receipt._id)) throw new ConvexError('Refund receipt unavailable.');
  const collectedPaise = receipt?.amountPaise ?? 0, refundedPaise = refund?.amountPaise ?? 0;
  const money = (entry: typeof receipt): Money => entry ? { id: entry._id, amountPaise: entry.amountPaise, method: entry.method, recordedAt: entry.recordedAt } : null;
  return { ...base, title: booking.serviceName, person: booking.visitorName ?? (booking.source === 'walk-in' ? 'Unnamed walk-in' : 'Unnamed visitor'), phone: booking.phone ?? '', source: booking.source,
    status: `Attendance: ${booking.status}`, valuePaise: booking.pricePaise,
    uncollectedPaise: receipt || booking.status === 'cancelled' ? 0 : booking.pricePaise,
    collectedPaise, refundedPaise, netPaise: collectedPaise - refundedPaise, refunds: refund ? [money(refund)!] : [], refundsComplete: true, returnQuantities: [], receipt: money(receipt), refund: money(refund),
    detail: `${booking.serviceName} · ${new Date(booking.startsAt).toISOString()} · ${booking.durationMinutes} minutes`,
    href: `/dashboard/${booking.businessId}#appointment-records` };
}
export const candidates = query({
  args: { ...scope, kind: historyKind, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, customerId, kind, paginationOpts }) => {
    await ownedCustomer(ctx, businessId, customerId);
    const table = kind === 'appointment' ? 'appointments' : kind === 'order' ? 'orders' : 'inquirySubmissions';
    const result = await ctx.db.query(table).withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, 20), maximumBytesRead: 1_000_000 });
    return { ...result, page: await Promise.all(result.page.map(async record => {
      const link = await association(ctx, businessId, record._id);
      const linkedCustomer = link?.customerId ? await ownedCustomer(ctx, businessId, link.customerId) : null;
      return { ...await project(ctx, await ownedRecord(ctx, businessId, record._id, kind)), version: link?.version ?? 0, customerId: link?.customerId ?? null, customerName: linkedCustomer?.name ?? null };
    })) };
  },
});
export const change = mutation({
  args: { businessId: v.id('businesses'), customerId: v.union(v.id('customers'), v.null()), recordId: historyRecordId, kind: historyKind, expectedVersion: v.number(), requestKey: v.string() },
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.businessId);
    if (args.customerId) await ownedCustomer(ctx, args.businessId, args.customerId);
    const record = await ownedRecord(ctx, args.businessId, args.recordId, args.kind);
    const link = await association(ctx, args.businessId, args.recordId);
    if (!Number.isSafeInteger(args.expectedVersion) || args.expectedVersion < 0 || !/^[a-zA-Z0-9_-]{8,100}$/.test(args.requestKey)) throw new ConvexError('Use a valid association version and request key.');
    const previous = await ctx.db.query('customerAssociationChanges').withIndex('by_business_request', q => q.eq('businessId', args.businessId).eq('requestKey', args.requestKey)).unique();
    if (previous) {
      if (previous.customerId !== args.customerId || previous.recordId !== args.recordId || previous.kind !== args.kind || previous.expectedVersion !== args.expectedVersion) throw new ConvexError('This request key was already used for different association details.');
      return previous.version;
    }
    if ((link?.version ?? 0) !== args.expectedVersion) throw new ConvexError('This association changed. Review the current customer before trying again.');
    const identity = await requireIdentity(ctx);
    if (!identity) throw new ConvexError('Sign in again to continue.');
    const version = args.expectedVersion + 1;
    if (link) await ctx.db.patch('customerAssociations', link._id, { customerId: args.customerId, version });
    else await ctx.db.insert('customerAssociations', { businessId: args.businessId, recordId: args.recordId, kind: args.kind, customerId: args.customerId, version, recordCreatedAt: record.record._creationTime });
    await ctx.db.insert('customerAssociationChanges', { ...args, version, actorId: identity._id, recordedAt: Date.now() });
    return version;
  },
});
export const list = query({
  args: { ...scope, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, customerId, paginationOpts }) => {
    await ownedCustomer(ctx, businessId, customerId);
    const result = await ctx.db.query('customerAssociations').withIndex('by_customer_created', q => q.eq('businessId', businessId).eq('customerId', customerId)).order('desc').paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, 20), maximumBytesRead: 1_000_000 });
    return { ...result, page: await Promise.all(result.page.map(async link => ({ ...await project(ctx, await ownedRecord(ctx, businessId, link.recordId, link.kind)), version: link.version }))) };
  },
});
export const spending = query({
  args: scope,
  handler: async (ctx, { businessId, customerId }) => {
    await ownedCustomer(ctx, businessId, customerId);
    const links = await ctx.db.query('customerAssociations').withIndex('by_customer_created', q => q.eq('businessId', businessId).eq('customerId', customerId)).order('desc').take(101);
    const totals = { unresolvedDeliveryCount: 0, collectedPaise: 0, refundedPaise: 0, netPaise: 0, uncollectedPaise: 0 };
    let bytes = 0;
    for (const link of links.slice(0, 100)) {
      const source = await ownedRecord(ctx, businessId, link.recordId, link.kind);
      bytes += new TextEncoder().encode(JSON.stringify(source.record)).byteLength;
      if (bytes > 1_000_000) return { available: false as const, complete: false, ...totals, collectedPaise: null, refundedPaise: null, netPaise: null, uncollectedPaise: null };
      const row = await project(ctx, source, false);
      totals.unresolvedDeliveryCount += row.deliveryPending ? 1 : 0;
      for (const field of ['collectedPaise', 'refundedPaise', 'netPaise', 'uncollectedPaise'] as const) {
        const next = totals[field] + row[field];
        if (!Number.isSafeInteger(next)) return { available: false as const, complete: false, ...totals, collectedPaise: null, refundedPaise: null, netPaise: null, uncollectedPaise: null };
        totals[field] = next;
      }
    }
    return { available: true as const, complete: links.length <= 100, ...totals };
  },
});
