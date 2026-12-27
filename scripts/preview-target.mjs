// Deliberate source-code pins: editing a manifest or inherited CLI context cannot
// silently choose another resource. Production uses a different workflow.
export function assertPreviewTarget(target) {
  if (target.vercel.projectId !== 'prj_rVUYjKCyqf6ZMzl1VulWZgLUC8vy' ||
    target.vercel.orgId !== 'team_BDwViNdBAXzGUUdQvZXmNdD8' ||
    target.vercel.scope !== 'muneeb-wafaies-projects' || target.vercel.projectName !== 'aigent-next-preview' ||
    target.vercel.environment !== 'preview' || target.convex.type !== 'dev' ||
    target.convex.reference !== 'muneebwafaie0:aigent-next-preview:dev/hosted-review' ||
    target.convex.deployment !== 'strong-orca-807' || target.convex.url !== 'https://strong-orca-807.convex.cloud' ||
    target.convex.hostnameSuffix !== 'preview-storefront.invalid') throw new Error('Preview manifest does not match the pinned isolated resources.');
  previewAssignments(target);
}

export function previewAssignments(target) {
  const assignments = target.testAliases?.assignments ?? [];
  if (!assignments.length) return [];
  if (assignments.length !== 2 || !assignments.every((entry, index) =>
    entry.label === ['A', 'B'][index] &&
    new RegExp(`^aigent-test6-${entry.label.toLowerCase()}-[a-z0-9]{6,12}\\.vercel\\.app$`).test(entry.hostname) &&
    /^[a-z0-9]{32}$/.test(entry.businessId) && entry.previousHostname === `test-6-${entry.label.toLowerCase()}.preview-storefront.invalid` &&
    entry.hostname !== new URL(target.vercel.ownerOrigin).hostname) ||
    new Set(assignments.map(entry => entry.businessId)).size !== 2) throw new Error('Invalid fixed test alias assignments in the preview manifest.');
  return assignments.map(({ hostname, businessId }) => ({ hostname, businessId }));
}
