import 'server-only';

export function ownerOrigin() {
  // Vercel supplies this deployment's exact hostname. Never trust request headers
  // or treat vercel.app as a platform-controlled tenant suffix.
  const assigned = process.env.AIGENT_ASSIGNED_PREVIEW === '1' && process.env.VERCEL_ENV === 'preview'
    && /^[a-z0-9-]+\.vercel\.app$/.test(process.env.VERCEL_URL ?? '')
    ? `https://${process.env.VERCEL_URL}` : undefined;
  const configured = process.env.OWNER_ORIGIN ?? assigned ?? (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : undefined);
  if (!configured) throw new Error('Set OWNER_ORIGIN to the platform owner origin.');
  const origin = new URL(configured);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash || (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && local))) {
    throw new Error('OWNER_ORIGIN must be an HTTPS origin (HTTP is allowed on loopback).');
  }
  return origin;
}

export function isOwnerHost(host: string | null) {
  return host?.toLowerCase() === ownerOrigin().host;
}
