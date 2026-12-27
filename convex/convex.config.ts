import { defineApp } from 'convex/server';
import { v } from 'convex/values';

export default defineApp({ env: {
  CLERK_JWT_ISSUER_DOMAIN: v.string(),
  PLATFORM_HOSTNAME_SUFFIX: v.string(),
  OWNER_HOSTNAME: v.string(),
  AIGENT_ASSIGNED_PREVIEW: v.optional(v.literal('1')),
  AIGENT_PREVIEW_TEST_ALIASES: v.optional(v.string()),
} });
