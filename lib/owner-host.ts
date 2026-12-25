import 'server-only';

export function ownerOrigin() {
  const configured = process.env.OWNER_ORIGIN ?? (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : undefined);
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
