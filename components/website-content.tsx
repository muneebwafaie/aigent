import type { CSSProperties, ReactNode } from 'react';
import type { Id } from '@/convex/_generated/dataModel';
import { defaultDesign, type WebsiteContent as Content } from '@/convex/lib/siteContent';
import { siteTemplate } from '@/convex/lib/siteTemplates';
import templates from './website-templates.module.css';

const fonts = { sans: 'Arial, Helvetica, sans-serif', serif: 'Georgia, Times, serif', rounded: 'Trebuchet MS, Arial, sans-serif' };

export function WebsiteContent({ content, as: Container = 'div', image, children }: { content: Content; as?: 'main' | 'div'; children?: ReactNode; image?: (id: Id<'media'>, alt: string, className: string) => ReactNode }) {
  const design = content.design ?? defaultDesign();
  const template = siteTemplate(design.templateId);
  const style = { backgroundColor: design.backgroundColor, color: design.textColor, fontFamily: fonts[design.font], '--site-accent': design.accentColor } as CSSProperties;
  return <Container className={`website-design site-content ${templates.frame} ${templates[template.id] ?? ''}`} style={style}>
    <div className={templates.layout}>
      <div className={templates.introduction}>
        {design.logoId && image?.(design.logoId, design.logoAlt || design.brandName || 'Business logo', 'website-logo')}
        <div className="website-brand eyebrow">{design.brandName || 'Welcome'}</div>
        <h1>{content.title}</h1>
        {content.description && <p className="storefront-intro">{content.description}</p>}
      </div>
      <div className={templates.details}>
        <div className={templates.sections}>
          {design.sections.map(section => <section key={section.id} className={`website-section website-section-${section.kind}`} style={{ textAlign: template.id === 'studio' ? 'left' : section.align }}>
            {section.kind === 'image' && section.imageId && image?.(section.imageId, section.imageAlt || section.heading || 'Business image', 'website-section-image')}
            {section.heading && <h2>{section.heading}</h2>}
            {section.body && <p>{section.body}</p>}
          </section>)}
        </div>
        {content.contact && <section className="storefront-contact" aria-label="Contact"><h2>Visit or get in touch</h2><p>{content.contact}</p></section>}
        {children}
      </div>
    </div>
  </Container>;
}
