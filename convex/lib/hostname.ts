// A registry key is a DNS hostname, independent of protocol, port and business ID.
// Deliberately accept ASCII DNS names only; this is platform-subdomain onboarding.
export function normalizeHostname(value: string): string | null {
  const match = /^([^:\s/?#@\\]+)(?::([0-9]{1,5}))?$/.exec(value.trim().toLowerCase());
  if (!match || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535))) return null;
  const hostname = match[1].replace(/\.$/, '');
  if (!hostname || hostname.length > 253 || !hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return hostname;
}
