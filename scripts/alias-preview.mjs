import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { root, manifest, command, convexCli, vercelJson, inspectTestAlias, assertPreviewDeployment } from './preview-support.mjs';
import { previewAssignments } from './preview-target.mjs';

try {
  if (process.argv.length > 3 || process.argv.slice(2).some(arg => arg !== '--check')) throw new Error('Only the optional read-only --check mode is supported.');
  const assignments = previewAssignments(manifest);
  if (assignments.length !== 2) throw new Error('Configure the two fixed test aliases first.');
  const project = await vercelJson(`/v9/projects/${manifest.vercel.projectId}`);
  if (project.id !== manifest.vercel.projectId || project.accountId !== manifest.vercel.orgId) throw new Error('Vercel project identity mismatch.');
  const deployment = await vercelJson(`/v13/deployments/${manifest.vercel.deploymentId}`);
  assertPreviewDeployment(deployment, { ready: true });
  if (`https://${deployment.url}` !== manifest.vercel.ownerOrigin) throw new Error('Owner origin does not match the recorded preview.');
  const prior = [];
  for (const { hostname } of assignments) prior.push({ hostname, previous: await inspectTestAlias(hostname) });
  if (process.argv.includes('--check')) {
    console.log(JSON.stringify({ checkedAt: new Date().toISOString(), projectId: project.id, accountId: project.accountId, deploymentId: deployment.id, aliases: prior, note: 'Absent aliases are not reserved; global availability is confirmed only by assignment.' }));
  } else {
    if (!['configured-awaiting-ready-deployment-and-alias-assignment', 'aliases-assigned-awaiting-hostname-and-https-verification', 'partially-assigned-check-manifest-before-continuing'].includes(manifest.testAliases.status)) throw new Error('Deploy the reviewed alias support before assigning aliases.');
    for (const [key, expected] of Object.entries({ AIGENT_ASSIGNED_PREVIEW: '1', AIGENT_PREVIEW_TEST_ALIASES: JSON.stringify(assignments), OWNER_HOSTNAME: deployment.url, PLATFORM_HOSTNAME_SUFFIX: manifest.convex.hostnameSuffix })) {
      const { stdout } = await command(process.execPath, [convexCli, 'env', 'get', key, '--deployment', manifest.convex.reference]);
      if (stdout.trim() !== expected) throw new Error(`Backend preview configuration mismatch: ${key}.`);
    }
    // Preserve prior mappings before the first write, including partial failure.
    if (manifest.testAliases.rollbackForDeploymentId !== deployment.id) {
      manifest.testAliases.previousMappings = prior;
      manifest.testAliases.rollbackForDeploymentId = deployment.id;
    }
    manifest.testAliases.status = 'partially-assigned-check-manifest-before-continuing';
    await writeFile(join(root, 'deployment/preview.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    for (const { hostname } of assignments) {
      // Recheck immediately before writing. Never delete an alias or use takeover.
      await inspectTestAlias(hostname);
      await vercelJson(`/v2/deployments/${deployment.id}/aliases`, { alias: hostname });
      const assigned = await inspectTestAlias(hostname);
      if (assigned?.deploymentId !== deployment.id) throw new Error(`Alias verification failed for ${hostname}.`);
      manifest.testAliases.assignments.find(entry => entry.hostname === hostname).providerAliasId = assigned.uid;
      await writeFile(join(root, 'deployment/preview.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    }
    manifest.testAliases.status = 'aliases-assigned-awaiting-hostname-and-https-verification';
    manifest.testAliases.assignedDeploymentId = deployment.id;
    manifest.testAliases.assignedAt = new Date().toISOString();
    await writeFile(join(root, 'deployment/preview.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    console.log('Both fixed test aliases point to the recorded preview. Save their bound business hostnames through the authenticated owner API, then verify HTTPS.');
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
