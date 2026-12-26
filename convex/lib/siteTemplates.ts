import { v, type Infer } from 'convex/values';
import type { WebsiteDesign } from './siteContent';

export const templateIdValidator = v.union(v.literal('classic'), v.literal('studio'), v.literal('editorial'));
export type TemplateId = Infer<typeof templateIdValidator>;

export const siteTemplates = {
  classic: { id: 'classic', name: 'Classic', basicEligible: true, description: 'A spacious single column with rounded images and outlined highlights.' },
  studio: { id: 'studio', name: 'Studio', basicEligible: true, description: 'An introduction beside your content on desktop, stacked on phones. Ruled sections, wide square-edged images and left-aligned text.' },
  editorial: { id: 'editorial', name: 'Editorial', basicEligible: false, description: 'A centered masthead above numbered section cards in two columns on desktop, stacked on phones. Strong accent rules frame your stories.' },
} as const satisfies Record<TemplateId, { id: TemplateId; name: string; basicEligible: boolean; description: string }>;

export function siteTemplate(id: TemplateId = 'classic') { return siteTemplates[id]; }

// Only Basic exists in this pilot. Unknown tiers cannot confer publication rights.
export function templatePublicationAllowed(id: TemplateId | undefined, tier: string) {
  return tier === 'basic' && siteTemplate(id).basicEligible;
}

export function templateAdjustments(design: WebsiteDesign) {
  const adjustments: string[] = [];
  if (design.templateId === 'studio') {
    design.sections.forEach((section, index) => {
      if (section.align === 'center') adjustments.push(`Studio displays section text left aligned: Section ${index + 1}${section.heading ? ` (${section.heading})` : ''}. Your saved center alignment is retained for other templates. Choose Left in the editor or switch templates if needed.`);
    });
    if (design.sections.some(section => section.kind === 'image' && section.imageId)) adjustments.push('Section images use a wider crop in Studio. Check the subject in desktop and phone preview; replace the draft image if needed. Original files are retained.');
  }
  return adjustments;
}
