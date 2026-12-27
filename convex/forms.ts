import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { query, mutation, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { requireIdentity, requireOwner } from './lib/access';
import { formDefinitionValidator, formAnswerValidator, type FormDefinition } from './lib/inquiryFormSchema';
import { normalizeHostname } from './lib/hostname';
import { registeredSite } from './sites';

async function ownedForm(ctx: QueryCtx, businessId: Id<'businesses'>, formId: Id<'inquiryForms'>) {
  await requireOwner(ctx, businessId);
  const form = await ctx.db.get('inquiryForms', formId);
  if (!form || form.businessId !== businessId) throw new ConvexError('Form unavailable.');
  return form;
}

function definition(input: FormDefinition): FormDefinition {
  const title = input.title.trim(), description = input.description.trim();
  if (!title || title.length > 120) throw new ConvexError('Enter a form title of 1–120 characters.');
  if (description.length > 2000) throw new ConvexError('Use a form description up to 2,000 characters.');
  if (!input.fields.length || input.fields.length > 20) throw new ConvexError('Add between 1 and 20 fields.');
  const ids = new Set<string>();
  const fields = input.fields.map(field => {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(field.id) || ids.has(field.id)) throw new ConvexError('Each field needs its own stable field ID.');
    ids.add(field.id);
    const label = field.label.trim();
    if (!label || label.length > 120) throw new ConvexError('Enter a label of 1–120 characters for every field.');
    const choices = field.choices.map(choice => choice.trim());
    if (field.type === 'choice' && (choices.length < 2 || choices.length > 20 || choices.some(choice => !choice || choice.length > 120) || new Set(choices).size !== choices.length)) {
      throw new ConvexError(`Give ${label} between 2 and 20 different choices, each up to 120 characters.`);
    }
    if (field.type !== 'choice' && choices.length) throw new ConvexError('Only choice fields can have choices.');
    return { ...field, label, choices };
  });
  return { title, description, fields };
}

async function publicContext(ctx: QueryCtx, businessId: Id<'businesses'>, input: string) {
  const hostname = normalizeHostname(input);
  const site = hostname && await registeredSite(ctx, hostname);
  return !!site && site.businessId === businessId && site.capabilities.forms;
}

export const list = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    await requireOwner(ctx, businessId);
    return ctx.db.query('inquiryForms').withIndex('by_business', q => q.eq('businessId', businessId)).take(20);
  },
});
export const get = query({
  args: { businessId: v.id('businesses'), formId: v.id('inquiryForms') },
  handler: (ctx, { businessId, formId }) => ownedForm(ctx, businessId, formId),
});
export const save = mutation({
  args: { businessId: v.id('businesses'), formId: v.optional(v.id('inquiryForms')), expectedRevision: v.optional(v.number()), definition: formDefinitionValidator },
  handler: async (ctx, { businessId, formId, expectedRevision, definition: input }) => {
    await requireOwner(ctx, businessId);
    const draft = definition(input);
    if (formId) {
      const form = await ownedForm(ctx, businessId, formId);
      if (expectedRevision !== form.revision) throw new ConvexError('This form changed. Reload and review the latest draft before saving.');
      await ctx.db.patch('inquiryForms', formId, { draft, revision: form.revision + 1 });
      return formId;
    }
    const last = await ctx.db.query('inquiryForms').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').first();
    const position = (last?.position ?? 0) + 1;
    if (position > 20) throw new ConvexError('This implementation supports up to 20 forms per business. Edit an existing form.');
    return ctx.db.insert('inquiryForms', { businessId, position, draft, revision: 1 });
  },
});
export const published = query({
  args: { businessId: v.id('businesses'), hostname: v.string() },
  handler: async (ctx, { businessId, hostname }) => {
    if (!await publicContext(ctx, businessId, hostname)) return [];
    const forms = await ctx.db.query('inquiryForms').withIndex('by_business', q => q.eq('businessId', businessId)).take(20);
    return forms.flatMap(form => form.published && form.publishedRevision !== undefined ? [{ formId: form._id, revision: form.publishedRevision, ...form.published }] : []);
  },
});
export const submit = mutation({
  args: { businessId: v.id('businesses'), hostname: v.string(), formId: v.id('inquiryForms'), revision: v.number(), answers: v.array(formAnswerValidator) },
  handler: async (ctx, { businessId, hostname, formId, revision, answers }) => {
    if (!await publicContext(ctx, businessId, hostname)) throw new ConvexError('This inquiry form is unavailable at this website.');
    const form = await ctx.db.get('inquiryForms', formId);
    if (!form || form.businessId !== businessId || !form.published) throw new ConvexError('This inquiry form is unavailable at this website.');
    if (form.publishedRevision !== revision) throw new ConvexError('This form was updated. Please use the updated form and send your inquiry again.');
    const fields = form.published.fields;
    const values = new Map<string, string>();
    if (answers.length > fields.length) throw new ConvexError('Use only the fields shown in this form, once each.');
    for (const answer of answers) {
      if (values.has(answer.fieldId) || !fields.some(field => field.id === answer.fieldId)) throw new ConvexError('Use only the fields shown in this form, once each.');
      values.set(answer.fieldId, answer.value.trim());
    }
    const errors: { fieldId: string; message: string }[] = [];
    const savedAnswers = fields.map(field => {
      const value = values.get(field.id) ?? '';
      let message = '';
      if (field.required && !value) message = `${field.label} is required.`;
      else if (value.length > 2000) message = `Use up to 2,000 characters for ${field.label}.`;
      else if (value && field.type === 'choice' && !field.choices.includes(value)) message = `Choose one of the listed options for ${field.label}.`;
      else if (value && field.type === 'date') {
        const date = /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00.000Z`);
        if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value || value.startsWith('0000')) message = `Enter a real date for ${field.label} (YYYY-MM-DD).`;
      }
      if (message) errors.push({ fieldId: field.id, message });
      return { fieldId: field.id, value };
    });
    if (errors.length) throw new ConvexError({ message: 'Check the highlighted fields and send your inquiry again.', fields: errors });
    // The definition is a response snapshot. No order, appointment, stock or capacity writes.
    await ctx.db.insert('inquirySubmissions', { businessId, formId, definition: form.published, revision, answers: savedAnswers });
    return { received: true };
  },
});
export const listSubmissions = query({
  args: { businessId: v.id('businesses'), formId: v.id('inquiryForms'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, formId, paginationOpts }) => {
    await ownedForm(ctx, businessId, formId);
    const result = await ctx.db.query('inquirySubmissions').withIndex('by_business_form', q => q.eq('businessId', businessId).eq('formId', formId)).order('desc').paginate(paginationOpts);
    return { ...result, page: result.page.map(item => ({ submissionId: item._id, receivedAt: item._creationTime, title: item.definition.title })) };
  },
});
export const getSubmission = query({
  args: { businessId: v.id('businesses'), formId: v.id('inquiryForms'), submissionId: v.id('inquirySubmissions') },
  handler: async (ctx, { businessId, formId, submissionId }) => {
    await ownedForm(ctx, businessId, formId);
    const submission = await ctx.db.get('inquirySubmissions', submissionId);
    if (!submission || submission.businessId !== businessId || submission.formId !== formId) throw new ConvexError('Submission unavailable.');
    return submission;
  },
});

// Review is explicit; opening a response never changes its state or answers.
export const markReviewed = mutation({
  args: { businessId: v.id('businesses'), formId: v.id('inquiryForms'), submissionId: v.id('inquirySubmissions') },
  handler: async (ctx, { businessId, formId, submissionId }) => {
    await ownedForm(ctx, businessId, formId);
    const item = await ctx.db.get('inquirySubmissions', submissionId);
    if (!item || item.businessId !== businessId || item.formId !== formId) throw new ConvexError('Submission unavailable.');
    if (item.reviewedAt !== undefined) return;
    const identity = await requireIdentity(ctx);
    if (!identity) throw new ConvexError('Sign in again to continue.');
    await ctx.db.patch('inquirySubmissions', submissionId, { reviewedAt: Date.now(), reviewedBy: identity._id });
  },
});
