import { mkdtemp, mkdir, cp, writeFile, chmod, rm, symlink } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { root, manifest, exec, command, vercel, vercelJson, credentials, convexCli, inspectTestAlias, assertPreviewDeployment } from './preview-support.mjs';
import { previewAssignments } from './preview-target.mjs';

let fixture;
try {
  if (process.argv.length > 2) throw new Error('This command accepts no production, project, domain or promotion overrides.');
  if (!process.env.AIGENT_VERCEL_CLI) throw new Error('Set AIGENT_VERCEL_CLI to the authenticated Vercel CLI JavaScript entrypoint.');
  const { stdout: beforeStatus } = await exec('git', ['status', '--porcelain'], { cwd: root });
  if (beforeStatus.trim()) throw new Error('Deploy only a clean reviewed commit; commit or remove pending source changes first.');
  const assignments = previewAssignments(manifest);
  const project = await vercelJson(`/v9/projects/${manifest.vercel.projectId}`);
  if (project.id !== manifest.vercel.projectId || project.accountId !== manifest.vercel.orgId || project.name !== manifest.vercel.projectName) throw new Error('Vercel project identity mismatch.');
  const bootstrap = await vercelJson(`/v13/deployments/${manifest.vercel.failedBootstrapDeployment}`);
  if (bootstrap.projectId !== project.id || bootstrap.readyState !== 'ERROR') throw new Error('Stop: preserve the recorded failed first deployment. Vercel forces a new project’s first deployment to production.');
  for (const { hostname } of assignments) await inspectTestAlias(hostname);
  const { secretKey, publishableKey } = await credentials();
  // Always preserve the exact isolated backend before synchronizing any code.
  // Private exports survive failures and are never staged into the deployment.
  const backupDir = await mkdtemp(join(homedir(), '.aigent-preview-backup-'));
  await chmod(backupDir, 0o700);
  const archive = join(backupDir, 'before-refresh.zip');
  await command(process.execPath, [convexCli, 'export', '--deployment', manifest.convex.reference, '--include-file-storage', '--path', archive]);
  await chmod(archive, 0o600);
  const { stdout: compatibleSchema } = await exec('git', ['show', `${manifest.sourceCommit}:convex/schema.ts`], { cwd: root });
  const backup = { createdAt: new Date().toISOString(), sourceDeployment: manifest.convex.deployment,
    compatibleSource: manifest.sourceCommit, compatibleSchemaSha256: createHash('sha256').update(compatibleSchema).digest('hex'),
    includeFileStorage: true, retention: 'private-outside-git-through-hosted-review' };
  await writeFile(join(backupDir, 'record.json'), JSON.stringify({ ...backup, archive, priorOwnerOrigin: manifest.vercel.ownerOrigin, testAliases: manifest.testAliases }, null, 2), { mode: 0o600 });
  console.log(`Private pre-refresh export retained at ${backupDir}.`);
  fixture = await mkdtemp(join(tmpdir(), 'aigent-preview-deploy-'));
  // Stage source only. Never upload/read developer env files, CLI credentials,
  // account links, local backend state, test artifacts, or Git history.
  const { stdout: files } = await exec('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root });
  for (const file of files.split('\0').filter(Boolean)) {
    if (/(^|\/)\.env|^(?:\.vercel|\.convex|\.git)\//.test(file)) continue;
    const destination = join(fixture, file);
    await mkdir(dirname(destination), { recursive: true });
    await cp(join(root, file), destination);
  }
  await cp(join(root, 'vercel.preview.json'), join(fixture, 'vercel.json'));
  await mkdir(join(fixture, '.vercel'));
  await writeFile(join(fixture, '.vercel/project.json'), JSON.stringify({ projectId: project.id, orgId: project.accountId, projectName: project.name }));
  await symlink(join(root, 'node_modules'), join(fixture, 'node_modules'), 'dir');
  const selector = join(fixture, '.env.preview-selector');
  await writeFile(selector, `CONVEX_DEPLOYMENT=dev:${manifest.convex.deployment}\n`, { mode: 0o600 });
  console.log('Synchronizing the isolated Convex development backend.');
  await command(process.execPath, [convexCli, 'dev', '--once', '--env-file', selector, '--tail-logs', 'disable'], { cwd: fixture });
  await rm(selector);
  if (assignments.length) {
    const aliasConfig = join(fixture, '.env.preview-aliases');
    await writeFile(aliasConfig, `AIGENT_ASSIGNED_PREVIEW=1\nAIGENT_PREVIEW_TEST_ALIASES='${JSON.stringify(assignments)}'\n`, { mode: 0o600 });
    await command(process.execPath, [convexCli, 'env', 'set', '--from-file', aliasConfig, '--deployment', manifest.convex.reference], { cwd: fixture });
    await rm(aliasConfig);
  }
  await rm(join(fixture, 'node_modules'));
  console.log('Setting only the new project’s preview environment.');
  const values = {
    CLERK_SECRET_KEY: secretKey,
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: publishableKey,
    NEXT_PUBLIC_CONVEX_URL: manifest.convex.url,
    AIGENT_ASSIGNED_PREVIEW: '1',
    AIGENT_PREVIEW_ORG_ID: project.accountId,
  };
  for (const [key, value] of Object.entries(values)) {
    const updated = await vercelJson(`/v10/projects/${project.id}/env?upsert=true`, { key, value, target: ['preview'], type: 'encrypted' });
    if (updated.failed?.length) throw new Error(`Could not configure preview variable ${key}.`);
  }
  console.log('Publishing the separate Vercel preview; no production promotion or domain changes.');
  const { stdout } = await vercel(['deploy', '--yes', '--target', 'preview', '--no-wait', '--json'], { cwd: fixture });
  const result = JSON.parse(stdout);
  const assignedUrl = result.url ?? result.deployment?.url;
  const host = new URL(assignedUrl?.startsWith('https://') ? assignedUrl : `https://${assignedUrl}`).hostname;
  if (!/^[a-z0-9-]+\.vercel\.app$/.test(host)) throw new Error('No assigned deployment URL returned. Inspect the separate preview project.');
  const deployment = await vercelJson(`/v13/deployments/${host}`);
  assertPreviewDeployment(deployment);
  const id = deployment.id;
  // Pin the same exact authority on the backend. .invalid keeps unfinished tenant
  // routing explicit without claiming Vercel’s shared namespace.
  await command(process.execPath, [convexCli, 'env', 'set', 'OWNER_HOSTNAME', host, '--deployment', manifest.convex.reference], { cwd: fixture });
  const { stdout: sha } = await exec('git', ['rev-parse', 'HEAD'], { cwd: root });
  if (manifest.vercel.ownerOrigin && manifest.vercel.deploymentId) {
    manifest.vercel.previousPreview = { ownerOrigin: manifest.vercel.ownerOrigin, deploymentId: manifest.vercel.deploymentId, sourceCommit: manifest.sourceCommit };
  }
  manifest.status = 'deployed-awaiting-smoke';
  manifest.preRefreshBackup = backup;
  if (manifest.testAliases) manifest.testAliases.status = 'configured-awaiting-ready-deployment-and-alias-assignment';
  delete manifest.smoke;
  delete manifest.smokeCheckedAt;
  delete manifest.recovery;
  manifest.sourceCommit = sha.trim();
  const { stdout: status } = await exec('git', ['status', '--porcelain'], { cwd: root });
  manifest.sourceHasUncommittedChanges = !!status.trim();
  manifest.deployedAt = new Date().toISOString();
  manifest.vercel.ownerOrigin = `https://${host}`;
  manifest.vercel.deploymentId = id;
  await writeFile(resolve(root, 'deployment/preview.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Preview created: https://${host}/sign-in`);
  console.log(`Deployment: ${id}. Check build readiness, then run npm run smoke:preview.`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { if (fixture) await rm(fixture, { recursive: true, force: true }); }
