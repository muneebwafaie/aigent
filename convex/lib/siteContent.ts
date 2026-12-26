import { ConvexError, v, type Infer } from 'convex/values';
import { templateIdValidator } from './siteTemplates';

export const designValidator = v.object({
  templateId: v.optional(templateIdValidator),
  brandName: v.string(), accentColor: v.string(), backgroundColor: v.string(), textColor: v.string(),
  font: v.union(v.literal('sans'), v.literal('serif'), v.literal('rounded')),
  logoId: v.optional(v.id('media')), logoAlt: v.optional(v.string()),
  sections: v.array(v.object({
    id: v.string(), kind: v.union(v.literal('text'), v.literal('image'), v.literal('callout')),
    heading: v.string(), body: v.string(),
    align: v.union(v.literal('left'), v.literal('center')),
    imageId: v.optional(v.id('media')), imageAlt: v.optional(v.string()),
  })),
});
export const contentValidator = v.object({
  title: v.string(), description: v.string(), contact: v.string(), design: v.optional(designValidator),
});
export type WebsiteDesign = Infer<typeof designValidator>;
export type WebsiteContent = Infer<typeof contentValidator>;
export type WebsiteSection = WebsiteDesign['sections'][number];

export function defaultDesign(): WebsiteDesign {
  return { brandName: '', accentColor: '#163b32', backgroundColor: '#f6f7ef', textColor: '#163b32', font: 'sans', sections: [] };
}

export function validateDesign(design: WebsiteDesign) {
  if (design.brandName.trim().length > 120 || (design.logoAlt?.length ?? 0) > 160 ||
      [design.accentColor, design.backgroundColor, design.textColor].some(color => !/^#[0-9a-f]{6}$/i.test(color))) {
    throw new ConvexError('Use a brand name up to 120 characters and six-digit hex colors.');
  }
  if (design.sections.length > 12 || new Set(design.sections.map(section => section.id)).size !== design.sections.length ||
      design.sections.some(section => !/^[a-zA-Z0-9_-]{1,64}$/.test(section.id) || section.heading.length > 120 || section.body.length > 2000 || (section.imageAlt?.length ?? 0) > 160 || (section.kind !== 'image' && section.imageId))) {
    throw new ConvexError('Use up to 12 sections with unique identifiers, headings up to 120 characters and text up to 2,000 characters.');
  }
  return { ...design, brandName: design.brandName.trim() };
}

export function websiteMediaIds(design?: WebsiteDesign) {
  return [...new Set([design?.logoId, ...(design?.sections.map(section => section.imageId) ?? [])].filter((id): id is NonNullable<typeof id> => !!id))];
}
