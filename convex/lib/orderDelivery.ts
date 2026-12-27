import { v, ConvexError } from 'convex/values';
import type { Infer } from 'convex/values';
import { defineTable } from 'convex/server';

export const deliverySettings = v.object({ enabled: v.boolean(), pinCodes: v.array(v.string()), feePaise: v.number() });
export const deliveryRequest = v.object({ address: v.string(), pinCode: v.string(), expectedFeePaise: v.union(v.number(), v.null()) });
export const deliverySnapshot = v.object({
  address: v.string(), pinCode: v.string(), coveragePinCodes: v.array(v.string()), standardFeePaise: v.number(),
  status: v.union(v.literal('standard'), v.literal('needs_quote'), v.literal('quoted'), v.literal('agreed')),
  feePaise: v.optional(v.number()),
  quoteId: v.optional(v.id('orderDeliveryQuotes')), quoteReason: v.optional(v.string()),
  quotedAt: v.optional(v.number()), agreedAt: v.optional(v.number()),
});
export const orderDeliveryQuotes = defineTable({
  businessId: v.id('businesses'), orderId: v.id('orders'), expectedQuoteId: v.union(v.id('orderDeliveryQuotes'), v.null()),
  feePaise: v.number(), subtotalPaise: v.number(), totalPaise: v.number(), currency: v.literal('INR'), reason: v.string(),
  quotedBy: v.id('identities'), quotedAt: v.number(), operationId: v.string(),
}).index('activity_quotedAt', ['businessId', 'quotedAt']).index('by_business', ['businessId']).index('by_order', ['orderId']).index('by_business_operation', ['businessId', 'operationId']);
export const orderDeliveryAgreements = defineTable({
  businessId: v.id('businesses'), orderId: v.id('orders'), quoteId: v.id('orderDeliveryQuotes'),
  agreedAt: v.number(), via: v.literal('private_link'),
}).index('activity_agreedAt', ['businessId', 'agreedAt']).index('by_quote', ['quoteId']).index('by_business', ['businessId']);
export const defaultDelivery = { enabled: false, pinCodes: [] as string[], feePaise: 0 };
export function deliveryResolved(order: { delivery?: Infer<typeof deliverySnapshot> }) { return !order.delivery || order.delivery.status === 'standard' || order.delivery.status === 'agreed'; }
export function assertDeliveryResolved(order: { delivery?: Infer<typeof deliverySnapshot> }) {
  if (!deliveryResolved(order)) throw new ConvexError('Resolve delivery approval and shopper quote agreement before payment or fulfillment.');
}

export function snapshotDelivery(settings: Infer<typeof deliverySettings> | undefined, input: Infer<typeof deliveryRequest> | undefined): Infer<typeof deliverySnapshot> | undefined {
  if (!input) return undefined;
  if (!settings?.enabled) throw new ConvexError('Delivery is not currently offered. Choose pickup or contact the retailer.');
  const address = input.address.trim(), pinCode = input.pinCode.trim();
  if (!address || address.length > 1000 || !/^[1-9]\d{5}$/.test(pinCode)) throw new ConvexError('Enter a delivery address up to 1,000 characters and a six-digit Indian PIN code.');
  const inside = settings.pinCodes.includes(pinCode), feePaise = inside ? settings.feePaise : null;
  if (input.expectedFeePaise !== feePaise) throw new ConvexError('Delivery coverage or fee changed. Review the current delivery offer before saving again.');
  return { address, pinCode, coveragePinCodes: settings.pinCodes, standardFeePaise: settings.feePaise,
    status: inside ? 'standard' : 'needs_quote', ...(feePaise === null ? {} : { feePaise }) };
}
