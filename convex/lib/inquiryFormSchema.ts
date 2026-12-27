import { defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';

export const formFieldValidator = v.object({
  id: v.string(), label: v.string(),
  type: v.union(v.literal('text'), v.literal('choice'), v.literal('date')),
  required: v.boolean(), choices: v.array(v.string()),
});
export const formDefinitionValidator = v.object({
  title: v.string(), description: v.string(), fields: v.array(formFieldValidator),
});
export type FormDefinition = Infer<typeof formDefinitionValidator>;
export type FormField = Infer<typeof formFieldValidator>;
export const formAnswerValidator = v.object({ fieldId: v.string(), value: v.string() });

export const inquiryForms = defineTable({
  businessId: v.id('businesses'), position: v.number(), draft: formDefinitionValidator,
  revision: v.number(), published: v.optional(formDefinitionValidator),
  publishedRevision: v.optional(v.number()),
}).index('by_business', ['businessId', 'position']);

export const inquirySubmissions = defineTable({
  businessId: v.id('businesses'), formId: v.id('inquiryForms'),
  definition: formDefinitionValidator, revision: v.number(),
  answers: v.array(formAnswerValidator),
  reviewedAt: v.optional(v.number()), reviewedBy: v.optional(v.id('identities')),
}).index('activity_reviewedAt', ['businessId', 'reviewedAt']).index('by_business', ['businessId']).index('by_business_form', ['businessId', 'formId']);
