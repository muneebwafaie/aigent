import { query, mutation, env, type QueryCtx } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { requireOwner } from './lib/access';
import { normalizeHostname } from './lib/hostname';
import { designValidator, validateDesign } from './lib/siteContent';
import { validateWebsiteMedia } from './lib/mediaAccess';
import { capabilitySetup, publishCapabilityDraft } from './lib/capabilitySetup';
import { noCapabilities } from './lib/capabilities';
import { publishFormDrafts } from './lib/inquiryPublication';
import { siteTemplate, templatePublicationAllowed } from './lib/siteTemplates';
import type { Id } from './_generated/dataModel';

const reservedLabels = new Set(['dashboard', 'login', 'sign-in', 'sign-up', 'auth', 'admin', 'app', 'www', 'api']);

function platformSuffix() {
  const suffix = normalizeHostname(env.PLATFORM_HOSTNAME_SUFFIX);
  if (!suffix || env.PLATFORM_HOSTNAME_SUFFIX.includes(':') || suffix === 'vercel.app' || suffix.endsWith('.vercel.app')) throw new ConvexError('The platform hostname suffix is not configured correctly.');
  return suffix;
}

// Operator-configured fixed aliases are for this isolated review backend only.
// They grant public hostname routing, never membership or owner login authority.
function previewAliases(ctx: QueryCtx): { hostname: string; businessId: Id<'businesses'> }[] {
  if (!env.AIGENT_PREVIEW_TEST_ALIASES || env.AIGENT_ASSIGNED_PREVIEW !== '1' ||
    env.CONVEX_CLOUD_URL !== 'https://strong-orca-807.convex.cloud' ||
    env.PLATFORM_HOSTNAME_SUFFIX !== 'preview-storefront.invalid') return [];
  const invalid = () => new ConvexError('The preview test hostname configuration is invalid.');
  let entries: unknown;
  try { entries = JSON.parse(env.AIGENT_PREVIEW_TEST_ALIASES); } catch { throw invalid(); }
  if (!Array.isArray(entries) || entries.length !== 2) throw invalid();
  const aliases: { hostname: string; businessId: Id<'businesses'> }[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || typeof entry.hostname !== 'string' || typeof entry.businessId !== 'string' ||
      !/^aigent-test6-[ab]-[a-z0-9]{6,12}\.vercel\.app$/.test(entry.hostname) ||
      entry.hostname === normalizeHostname(env.OWNER_HOSTNAME)) throw invalid();
    const businessId = ctx.db.normalizeId('businesses', entry.businessId);
    if (!businessId || aliases.some(alias => alias.hostname === entry.hostname || alias.businessId === businessId)) throw invalid();
    aliases.push({ hostname: entry.hostname, businessId });
  }
  return aliases;
}

function isReserved(hostname: string) {
  const suffix = platformSuffix();
  return hostname === suffix || hostname === normalizeHostname(env.OWNER_HOSTNAME) ||
    Array.from(reservedLabels).some(label => hostname === `${label}.${suffix}`);
}

function allowedHostname(ctx: QueryCtx, hostname: string, businessId: Id<'businesses'>) {
  const suffix = platformSuffix();
  const label = hostname.endsWith(`.${suffix}`) ? hostname.slice(0, -(suffix.length + 1)) : '';
  return (!!label && !label.includes('.')) || previewAliases(ctx).some(alias => alias.hostname === hostname && alias.businessId === businessId);
}

export async function registeredSite(ctx: QueryCtx, hostname: string) {
  if (isReserved(hostname)) return null;
  const entry = await ctx.db.query('hostnames').withIndex('by_hostname', q => q.eq('hostname', hostname)).unique();
  if (!entry || !allowedHostname(ctx, hostname, entry.businessId)) return null;
  const website = await ctx.db.query('websites').withIndex('by_business', q => q.eq('businessId', entry.businessId)).unique();
  if (!website?.published) return null;
  // Explicit public projection: draft, owner membership and business metadata stay private.
  const setup = await capabilitySetup(ctx, entry.businessId);
  return { businessId: entry.businessId, hostname, ...website.published, mediaBase: env.CONVEX_SITE_URL, capabilities: setup?.published ?? noCapabilities };
}

export const getDraft = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const business = await requireOwner(ctx, businessId);
    const website = await ctx.db.query('websites').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    const address = await ctx.db.query('hostnames').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    return {
      draft: website?.draft ?? { title: business.name, description: '', contact: '' },
      saved: !!website, hostname: address?.hostname ?? null, suffix: platformSuffix(),
      assignedPreviewHostname: previewAliases(ctx).find(alias => alias.businessId === businessId)?.hostname ?? null,
      publishedAt: website?.publishedAt ?? null, mediaBase: env.CONVEX_SITE_URL,
      templateEligible: templatePublicationAllowed(website?.draft.design?.templateId, business.tier),
    };
  },
});

export const saveHostname = mutation({
  args: { businessId: v.id('businesses'), hostname: v.string() },
  handler: async (ctx, { businessId, hostname: input }) => {
    await requireOwner(ctx, businessId);
    const hostname = normalizeHostname(input);
    if (!hostname) throw new ConvexError('Enter a valid website hostname, without a URL or path.');
    if (isReserved(hostname)) throw new ConvexError('This hostname is reserved for the platform.');
    const suffix = platformSuffix();
    if (!allowedHostname(ctx, hostname, businessId)) throw new ConvexError(`Choose one platform subdomain, such as your-business.${suffix}, or this business's assigned test hostname.`);
    // Both lookups and the write are one serializable mutation. Competing claims cannot win twice.
    const taken = await ctx.db.query('hostnames').withIndex('by_hostname', q => q.eq('hostname', hostname)).unique();
    if (taken && taken.businessId !== businessId) throw new ConvexError('This website address is already in use. Choose another.');
    const current = await ctx.db.query('hostnames').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    if (current) await ctx.db.patch('hostnames', current._id, { hostname });
    else await ctx.db.insert('hostnames', { hostname, businessId, kind: 'platform' });
    return hostname;
  },
});

export const publish = mutation({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const business = await requireOwner(ctx, businessId);
    const website = await ctx.db.query('websites').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    const address = await ctx.db.query('hostnames').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    if (!website || !address) throw new ConvexError('Save a website address and draft before publishing.');
    if (isReserved(address.hostname) || !allowedHostname(ctx, address.hostname, businessId)) throw new ConvexError('Save an allowed website hostname before publishing.');
    if (!templatePublicationAllowed(website.draft.design?.templateId, business.tier)) {
      throw new ConvexError(`${siteTemplate(website.draft.design?.templateId).name} is not included with Basic. Choose an included template to publish.`);
    }
    await validateWebsiteMedia(ctx, businessId, website.draft.design);
    await publishCapabilityDraft(ctx, businessId);
    await publishFormDrafts(ctx, businessId);
    await ctx.db.patch('websites', website._id, { published: website.draft, publishedAt: Date.now() });
  },
});

// The server render starts with a trusted ingress hostname; it never parses a slug into an ID.
export const resolveHostname = query({
  args: { hostname: v.string() },
  handler: async (ctx, { hostname: input }) => {
    const hostname = normalizeHostname(input);
    return hostname ? registeredSite(ctx, hostname) : null;
  },
});

// Direct reactive calls carry both parts of the bootstrapped context. Neither grants private access.
export const published = query({
  args: { businessId: v.id('businesses'), hostname: v.string() },
  handler: async (ctx, { businessId, hostname: input }) => {
    const hostname = normalizeHostname(input);
    const site = hostname && await registeredSite(ctx, hostname);
    return site && site.businessId === businessId ? site : null;
  },
});

export const saveDraft = mutation({
  args: { businessId: v.id('businesses'), title: v.string(), description: v.string(), contact: v.string(), design: v.optional(designValidator) },
  handler: async (ctx, { businessId, ...input }) => {
    await requireOwner(ctx, businessId);
    const draft = { title: input.title.trim(), description: input.description.trim(), contact: input.contact.trim() };
    if (!draft.title || draft.title.length > 120 || draft.description.length > 2000 || draft.contact.length > 500) {
      throw new ConvexError('Use a title of 1–120 characters, a description up to 2,000 characters and contact details up to 500 characters.');
    }
    const website = await ctx.db.query('websites').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    const design = input.design ? validateDesign(input.design) : website?.draft.design;
    await validateWebsiteMedia(ctx, businessId, design);
    const content = design ? { ...draft, design } : draft;
    if (website) await ctx.db.patch('websites', website._id, { draft: content });
    else await ctx.db.insert('websites', { businessId, draft: content });
  },
});
