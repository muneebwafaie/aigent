import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { requireOwner } from './lib/access';

const fields = { name: v.string(), phone: v.string(), email: v.string(), notes: v.string() };

export function customerDetails(input: { name: string; phone: string; email: string; notes: string }) {
  const name = input.name.trim();
  const phone = input.phone.trim();
  const email = input.email.trim();
  const notes = input.notes.trim();
  if (!name || name.length > 120) throw new ConvexError('Enter a customer name of 1–120 characters.');
  if (phone.length > 40 || (phone && !/^[+\d\s().-]+$/.test(phone))) throw new ConvexError('Enter a phone number of up to 40 characters.');
  if (email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new ConvexError('Enter a valid email address, or leave it blank.');
  if (notes.length > 2000) throw new ConvexError('Keep customer notes within 2,000 characters.');
  return { name, phone, email, notes, searchText: `${name} ${phone} ${phone.replace(/\D/g, '')} ${email}`, updatedAt: Date.now() };
}

export const list = query({
  args: { businessId: v.id('businesses'), search: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, search, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    const text = search.trim();
    if (text.length > 160 || text.split(/\s+/).length > 16) throw new ConvexError('Search with up to 160 characters and 16 words.');
    if (text) {
      const term = /^[+\d\s().-]+$/.test(text) ? text.replace(/\D/g, '') : text;
      return ctx.db.query('customers').withSearchIndex('search_details', q => q.search('searchText', term).eq('businessId', businessId)).paginate(paginationOpts);
    }
    return ctx.db.query('customers').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').paginate(paginationOpts);
  },
});

export const get = query({
  args: { businessId: v.id('businesses'), customerId: v.id('customers') },
  handler: async (ctx, { businessId, customerId }) => {
    await requireOwner(ctx, businessId);
    const customer = await ctx.db.get('customers', customerId);
    if (!customer || customer.businessId !== businessId) throw new ConvexError('Customer unavailable.');
    return customer;
  },
});

export const create = mutation({
  args: { businessId: v.id('businesses'), ...fields },
  handler: async (ctx, { businessId, ...input }) => {
    const business = await requireOwner(ctx, businessId);
    // Contact details are not identity keys: every manual addition is a separate person.
    const id = await ctx.db.insert('customers', { businessId, ...customerDetails(input) });
    await ctx.db.patch('businesses', businessId, { customerRevision: (business.customerRevision ?? 0) + 1 });
    return id;
  },
});

export const update = mutation({
  args: { businessId: v.id('businesses'), customerId: v.id('customers'), ...fields },
  handler: async (ctx, { businessId, customerId, ...input }) => {
    const business = await requireOwner(ctx, businessId);
    const customer = await ctx.db.get('customers', customerId);
    if (!customer || customer.businessId !== businessId) throw new ConvexError('Customer unavailable.');
    await ctx.db.patch('customers', customerId, customerDetails(input));
    await ctx.db.patch('businesses', businessId, { customerRevision: (business.customerRevision ?? 0) + 1 });
  },
});
