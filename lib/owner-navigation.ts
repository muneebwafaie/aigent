// Only workspace destinations can survive an authentication round trip.
export function workspaceReturn(value: string | string[] | undefined) {
  return typeof value === 'string' && value.trim() === value && /^\/dashboard(?:\/[a-zA-Z0-9]+(?:\/(?:customers(?:\/[a-zA-Z0-9]+)?|products))?)?$/.test(value) ? value : '/dashboard';
}
