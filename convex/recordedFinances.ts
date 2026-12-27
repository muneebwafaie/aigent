import { ConvexError, v } from 'convex/values';
import { query } from './_generated/server';
import { requireOwner } from './lib/access';
import { capabilitySetup } from './lib/capabilitySetup';
import type { Doc } from './_generated/dataModel';
import { deliveryResolved } from './lib/orderDelivery';

const source = v.union(v.literal('all'), v.literal('website'), v.literal('phone'), v.literal('walk-in'));
const method = v.union(v.literal('all'), v.literal('cash'), v.literal('upi'), v.literal('other'));
class Unavailable extends Error {}
function midnight(date: string) {
  const time = Date.parse(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) throw new ConvexError('Choose valid UTC dates.');
  return time;
}
function add(a: number, b: number) {
  if (!Number.isSafeInteger(b) || b < 0 || !Number.isSafeInteger(a + b)) throw new Unavailable();
  return a + b;
}
function empty(attributed: boolean) {
  return { valuePaise: attributed ? 0 : null, outstandingPaise: attributed ? 0 : null, collectedPaise: 0, refundedPaise: 0, netPaise: 0 };
}

// One transactional snapshot, explicit shared read budget. Never return partial sums.
// No records, contacts, audit notes, retry keys or private bearer material leave here.
export const report = query({
  args: { businessId: v.id('businesses'), fromDate: v.string(), throughDate: v.string(), source, method },
  handler: async (ctx, args) => {
    const { businessId } = args;
    await requireOwner(ctx, businessId);
    const start = midnight(args.fromDate), end = midnight(args.throughDate) + 86_400_000;
    if (end <= start) throw new ConvexError('The through date must be on or after the from date.');
    const setup = await capabilitySetup(ctx, businessId), enabled = setup?.published ?? setup?.draft;
    const orderHistory = await ctx.db.query('orders').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    const appointmentHistory = await ctx.db.query('appointments').withIndex('by_business_source', q => q.eq('businessId', businessId)).first();
    const ordersVisible = !!enabled?.commerce || !!orderHistory;
    const appointmentsVisible = !!enabled?.appointments || !!appointmentHistory;
    const visibility = { ordersVisible, appointmentsVisible };
    const orders = { ...empty(args.method === 'all'), unresolvedDeliveryCount: args.method === 'all' ? 0 : null, provisionalValuePaise: args.method === 'all' ? 0 : null };
    const appointments = empty(args.method === 'all');
    let rows = 0, bytes = 0;
    const encoder = new TextEncoder();
    function account(record: object | null) {
      if (!record) return;
      rows++; bytes += encoder.encode(JSON.stringify(record)).byteLength;
      if (rows > 1000 || bytes > 2_000_000) throw new Unavailable();
    }
    function owned(record: { businessId: unknown } | null) {
      account(record);
      if (!record || record.businessId !== businessId) throw new Unavailable();
    }
    const matches = (entry: { source: string; method: string }) => (args.source === 'all' || entry.source === args.source) && (args.method === 'all' || entry.method === args.method);
    try {
      account(orderHistory); account(appointmentHistory);
      if (args.method === 'all') {
        if (args.source === 'all' || args.source === 'website') for await (const order of ctx.db.query('orders').withIndex('by_business', q => q.eq('businessId', businessId).gte('_creationTime', start).lt('_creationTime', end))) {
          owned(order);
          if (!deliveryResolved(order)) {
            orders.unresolvedDeliveryCount = add(orders.unresolvedDeliveryCount!, 1);
            orders.provisionalValuePaise = add(orders.provisionalValuePaise!, order.totalPaise);
            continue;
          }
          orders.valuePaise = add(orders.valuePaise!, order.totalPaise);
          if (order.acceptanceStatus === 'accepted' && order.cancellationStatus !== 'confirmed') {
            const receipt = await ctx.db.query('orderReceipts').withIndex('by_order', q => q.eq('orderId', order._id)).first();
            if (receipt) owned(receipt);
            orders.outstandingPaise = add(orders.outstandingPaise!, receipt ? 0 : order.totalPaise);
          }
        }
        const sources = args.source === 'all' ? ['website', 'phone', 'walk-in'] as const : [args.source];
        for (const selected of sources) for await (const booking of ctx.db.query('appointments').withIndex('by_business_source', q => q.eq('businessId', businessId).eq('source', selected).gte('_creationTime', start).lt('_creationTime', end))) {
          owned(booking);
          appointments.valuePaise = add(appointments.valuePaise!, booking.pricePaise);
          if (booking.status !== 'cancelled') {
            const receipt = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', booking._id).eq('kind', 'receipt')).first();
            if (receipt) owned(receipt);
            appointments.outstandingPaise = add(appointments.outstandingPaise!, receipt ? 0 : booking.pricePaise);
          }
        }
      }
      if (args.source === 'all' || args.source === 'website') {
        for await (const receipt of ctx.db.query('orderReceipts').withIndex('by_business_recorded', q => q.eq('businessId', businessId).gte('recordedAt', start).lt('recordedAt', end))) {
          owned(receipt);
          if (!matches(receipt)) continue;
          const order = await ctx.db.get('orders', receipt.orderId); owned(order);
          if (order!.source !== receipt.source) throw new Unavailable();
          orders.collectedPaise = add(orders.collectedPaise, receipt.amountPaise);
        }
        for await (const refund of ctx.db.query('orderRefunds').withIndex('by_business_recorded', q => q.eq('businessId', businessId).gte('recordedAt', start).lt('recordedAt', end))) {
          owned(refund);
          if (!matches(refund)) continue;
          const order = await ctx.db.get('orders', refund.orderId); owned(order);
          const receipt = await ctx.db.get('orderReceipts', refund.receiptId); owned(receipt);
          if (receipt!.orderId !== order!._id || receipt!.source !== refund.source || order!.source !== refund.source || refund.amountPaise < 1 || refund.amountPaise > receipt!.amountPaise) throw new Unavailable();
          orders.refundedPaise = add(orders.refundedPaise, refund.amountPaise);
        }
      }
      for await (const entry of ctx.db.query('appointmentMoney').withIndex('by_business_recorded', q => q.eq('businessId', businessId).gte('recordedAt', start).lt('recordedAt', end))) {
        owned(entry);
        if (!matches(entry)) continue;
        const booking = await ctx.db.get('appointments', entry.appointmentId); owned(booking);
        if (booking!.source !== entry.source) throw new Unavailable();
        if (entry.kind === 'receipt') appointments.collectedPaise = add(appointments.collectedPaise, entry.amountPaise);
        else {
          const receipt: Doc<'appointmentMoney'> | null = entry.receiptId ? await ctx.db.get('appointmentMoney', entry.receiptId) : null; owned(receipt);
          if (receipt!.kind !== 'receipt' || receipt!.appointmentId !== entry.appointmentId || receipt!.source !== entry.source || receipt!.amountPaise !== entry.amountPaise) throw new Unavailable();
          appointments.refundedPaise = add(appointments.refundedPaise, entry.amountPaise);
        }
      }
      orders.netPaise = orders.collectedPaise - orders.refundedPaise;
      appointments.netPaise = appointments.collectedPaise - appointments.refundedPaise;
      const totals = { valuePaise: args.method === 'all' ? add(orders.valuePaise!, appointments.valuePaise!) : null,
        outstandingPaise: args.method === 'all' ? add(orders.outstandingPaise!, appointments.outstandingPaise!) : null,
        collectedPaise: add(orders.collectedPaise, appointments.collectedPaise), refundedPaise: add(orders.refundedPaise, appointments.refundedPaise), netPaise: 0 };
      totals.netPaise = totals.collectedPaise - totals.refundedPaise;
      return { ...visibility, complete: true, totals, orders, appointments };
    } catch (error) {
      if (!(error instanceof Unavailable)) throw error;
      return { ...visibility, complete: false, totals: null, orders: null, appointments: null };
    }
  },
});
