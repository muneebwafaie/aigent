import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { requireOwner } from './lib/access';
import { customerCsv } from './lib/customerCsv';
import { customerDetails } from './customers';
import type { Doc } from './_generated/dataModel';

export const preview = mutation({
  args: { businessId: v.id('businesses'), csv: v.string() },
  handler: async (ctx, { businessId, csv }) => {
    const business = await requireOwner(ctx, businessId);
    const directory = await ctx.db.query('customers').withIndex('by_business', q => q.eq('businessId', businessId)).take(2001);
    if (directory.length > 2000) throw new ConvexError('Import matching supports up to 2,000 existing customers per business. No changes were made.');
    const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
    const input = customerCsv(csv);
    const references = new Map<string, number>();
    for (const row of input) references.set(row.externalId, (references.get(row.externalId) ?? 0) + 1);
    const rows: Doc<'customerImports'>['rows'] = [];
    for (const { customerId, wrongColumns, ...row } of input) {
      let reason = '';
      try {
        if (wrongColumns) throw new ConvexError('The number of cells must match the headers.');
        if (!row.externalId || row.externalId.length > 120) throw new ConvexError('Supply a stable external_id of 1–120 characters.');
        if (references.get(row.externalId)! > 1) throw new ConvexError('Duplicate external_id in this file. Give each person one unique reference.');
        customerDetails(row);
      } catch (error) { reason = error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Invalid row.'; }
      if (reason) { rows.push({ ...row, kind: 'invalid', reason, candidates: [], fixed: false }); continue; }
      const binding = await ctx.db.query('customerImportKeys').withIndex('by_business_reference', q => q.eq('businessId', businessId).eq('externalId', row.externalId)).unique();
      const explicitId = customerId ? ctx.db.normalizeId('customers', customerId) : null;
      const explicit = explicitId ? await ctx.db.get('customers', explicitId) : null;
      if ((customerId && (!explicit || explicit.businessId !== businessId)) || (binding && explicitId && binding.customerId !== explicitId)) {
        rows.push({ ...row, kind: 'invalid', reason: 'Customer reference unavailable or conflicts with this accepted external_id.', candidates: [], fixed: false }); continue;
      }
      const fixedId = binding?.customerId ?? explicitId;
      if (fixedId) {
        const target = await ctx.db.get('customers', fixedId);
        if (!target || target.businessId !== businessId) {
          rows.push({ ...row, kind: 'invalid', reason: 'Customer reference unavailable.', candidates: [], fixed: false }); continue;
        }
        rows.push({ ...row, kind: 'match', reason: binding ? 'Previously accepted external_id.' : 'Explicit customer_id.', candidates: [fixedId], fixed: true }); continue;
      }
      const strong = directory.filter(person => row.email && normalize(person.name) === normalize(row.name) && normalize(person.email) === normalize(row.email));
      const candidates = strong.length ? strong : directory.filter(person => normalize(person.name) === normalize(row.name) || (row.email && normalize(person.email) === normalize(row.email)) || (row.phone.replace(/\D/g, '') && person.phone.replace(/\D/g, '') === row.phone.replace(/\D/g, '')));
      if (candidates.length > 5) {
        rows.push({ ...row, kind: 'invalid', reason: 'More than five possible matches. Supply a customer_id to identify the intended person.', candidates: [], fixed: false }); continue;
      }
      rows.push({ ...row, kind: strong.length === 1 ? 'match' : candidates.length ? 'ambiguous' : 'addition', reason: strong.length === 1 ? 'Name and email match. Review before updating.' : candidates.length ? 'Similar contact details are not identity. Choose a person or add a separate customer.' : '', candidates: candidates.map(person => person._id), fixed: false });
    }
    return ctx.db.insert('customerImports', { businessId, csv, rows, revision: business.customerRevision ?? 0 });
  },
});

export const get = query({
  args: { businessId: v.id('businesses'), importId: v.id('customerImports') },
  handler: async (ctx, { businessId, importId }) => {
    const business = await requireOwner(ctx, businessId);
    const batch = await ctx.db.get('customerImports', importId);
    if (!batch || batch.businessId !== businessId) throw new ConvexError('Import unavailable.');
    const rows = await Promise.all(batch.rows.map(async row => ({ ...row, candidateDetails: await Promise.all(row.candidates.map(async customerId => {
      const customer = await ctx.db.get('customers', customerId);
      if (!customer || customer.businessId !== businessId) throw new ConvexError('Customer unavailable.');
      return customer;
    })) })));
    return { ...batch, rows, stale: !batch.result && batch.revision !== (business.customerRevision ?? 0) };
  },
});

export const apply = mutation({
  args: { businessId: v.id('businesses'), importId: v.id('customerImports'), decisions: v.array(v.object({ row: v.number(), action: v.union(v.literal('add'), v.literal('update'), v.literal('skip')), customerId: v.optional(v.id('customers')) })) },
  handler: async (ctx, { businessId, importId, decisions }) => {
    const business = await requireOwner(ctx, businessId);
    const batch = await ctx.db.get('customerImports', importId);
    if (!batch || batch.businessId !== businessId) throw new ConvexError('Import unavailable.');
    if (batch.result) return batch.result;
    // The revision covers changes to candidates and newly created possible matches, not just the selected target.
    if (batch.revision !== (business.customerRevision ?? 0)) throw new ConvexError('Customer records changed. Refresh preview and review every decision again.');
    if (new Set(decisions.map(d => d.row)).size !== decisions.length) throw new ConvexError('Review each row once.');
    const result = { added: 0, updated: 0, skipped: batch.rows.length };
    const targets = new Set<string>();
    for (const decision of decisions) {
      const row = batch.rows.find(row => row.row === decision.row);
      if (!row) throw new ConvexError('Row unavailable.');
      if (decision.action === 'skip') continue;
      if (row.kind === 'invalid') throw new ConvexError('Choose a permitted action for this row.');
      const binding = await ctx.db.query('customerImportKeys').withIndex('by_business_reference', q => q.eq('businessId', businessId).eq('externalId', row.externalId)).unique();
      let targetId;
      if (decision.action === 'add') {
        if (row.fixed || binding || decision.customerId) throw new ConvexError('This row must update its accepted customer or be skipped.');
        targetId = await ctx.db.insert('customers', { businessId, ...customerDetails(row) });
        result.added++;
      } else {
        const customerId = decision.customerId;
        const customer = customerId && await ctx.db.get('customers', customerId);
        if (!customer || customer.businessId !== businessId) throw new ConvexError('Customer unavailable.');
        if (!row.candidates.includes(customer._id) || (binding && binding.customerId !== customer._id)) throw new ConvexError('Choose a customer from the reviewed candidates.');
        if (targets.has(customer._id)) throw new ConvexError('Two rows target the same customer. Skip one or correct the file.');
        targets.add(customer._id);
        targetId = customer._id;
        await ctx.db.patch('customers', customer._id, customerDetails({ name: row.name, phone: row.phone || customer.phone, email: row.email || customer.email, notes: row.notes || customer.notes }));
        result.updated++;
      }
      if (!binding) await ctx.db.insert('customerImportKeys', { businessId, externalId: row.externalId, customerId: targetId });
      result.skipped--;
    }
    await ctx.db.patch('customerImports', importId, { result });
    if (result.added || result.updated) await ctx.db.patch('businesses', businessId, { customerRevision: (business.customerRevision ?? 0) + 1 });
    return result;
  },
});
