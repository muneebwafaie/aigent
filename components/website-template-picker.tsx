import type { WebsiteDesign } from '@/convex/lib/siteContent';
import { siteTemplate, siteTemplates, templateAdjustments, type TemplateId } from '@/convex/lib/siteTemplates';

export function WebsiteTemplatePicker({ design, onChange }: { design: WebsiteDesign; onChange: (templateId: TemplateId) => void }) {
  const template = siteTemplate(design.templateId);
  return <div>
    <label htmlFor="website-template">Website template</label>
    <select id="website-template" value={template.id} onChange={event => onChange(event.target.value as TemplateId)} aria-describedby="website-template-help">
      {Object.values(siteTemplates).map(item => <option key={item.id} value={item.id}>{item.name} · {item.basicEligible ? 'Included with Basic' : 'Premium preview'}</option>)}
    </select>
    <p id="website-template-help">{template.description} Content, images, colors, fonts and capability choices are retained when switching.</p>
    {!template.basicEligible && <p className="notice">Premium preview only. {template.name} is not included with Basic. You can customize and preview it, then choose an included template to publish.</p>}
    <TemplateAdjustments design={design} />
  </div>;
}

export function TemplateAdjustments({ design }: { design: WebsiteDesign }) {
  const adjustments = templateAdjustments(design);
  if (!adjustments.length) return null;
  return <section className="notice" aria-label="Template adjustments">
    <h3>Review template adjustments</h3>
    <ul>{adjustments.map(adjustment => <li key={adjustment}>{adjustment}</li>)}</ul>
  </section>;
}
