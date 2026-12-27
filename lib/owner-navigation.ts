// Only workspace destinations can survive an authentication round trip.
export function workspaceReturn(value: string | string[] | undefined) {
  return typeof value === 'string' && value.trim() === value && /^\/dashboard(?:\/[a-zA-Z0-9]+(?:\/(?:analytics|finances|customers(?:\/[a-zA-Z0-9]+)?|products(?:\/import)?|forms(?:\/[a-zA-Z0-9]+(?:\/submissions\/[a-zA-Z0-9]+)?)?))?)?$/.test(value) ? value : '/dashboard';
}
