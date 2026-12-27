// Invoked by smoke:preview -- --recovery under /tmp/aigent-local-e2e.lock.
// Cloud operations are export-only. Imports always select a newly created local
// deployment in its own private directory, after verifying its loopback URL.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, cp, symlink, readFile, writeFile, chmod, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { parseEnv } from 'node:util';
import { createHash } from 'node:crypto';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { root, manifest, command, convexCli, safeEnv } from './preview-support.mjs';

export async function recoveryDrill({ business, foreign, page, hostname }) {
  assert.equal(manifest.convex.type, 'dev');
  assert.equal(manifest.convex.deployment, 'strong-orca-807');
  assert.equal(manifest.convex.reference, 'muneebwafaie0:aigent-next-preview:dev/hosted-review');
  assert.match(business.provisioningKey, /^hosted-review-smoke-[a-f0-9-]{36}-a$/);
  assert.match(foreign.provisioningKey, /^hosted-review-smoke-[a-f0-9-]{36}-b$/);
  await command('git', ['diff', '--quiet', manifest.sourceCommit, '--', 'convex']);
  const privateDir = await mkdtemp(join(homedir(), '.aigent-recovery-backup-'));
  await chmod(privateDir, 0o700);
  const targets = [];
  const env = { ...safeEnv, CONVEX_AGENT_MODE: 'anonymous', CONVEX_DEPLOYMENT: '', CONVEX_DEPLOY_KEY: '' };
  let stage = 'hosted export';
  const evidence = { checkedAt: new Date().toISOString(), codeCommit: manifest.sourceCommit,
    schemaSha256: createHash('sha256').update(await readFile(join(root, 'convex/schema.ts'))).digest('hex'),
    sourceDeployment: manifest.convex.deployment, includeFileStorage: true,
    cloudWrites: 'none-by-recovery-drill', freshDirectoryPerTarget: true, sequentialLoopbackPortReuse: true, targets: [] };
  const jwt = () => page.evaluate(() => window.Clerk.session.getToken({ template: 'convex', skipCache: true }));
  async function api(target, kind, name, args) {
    const client = new ConvexHttpClient(target.url, { logger: false });
    client.setAuth(await jwt());
    return client[kind](makeFunctionReference(name), args);
  }
  const query = (target, name, args) => api(target, 'query', name, args);
  const mutate = (target, name, args) => api(target, 'mutation', name, args);
  async function localCommand(target, args) {
    assert.ok(target.url && new URL(target.url).hostname === '127.0.0.1');
    assert.ok(target.deployment?.startsWith('anonymous:'));
    // In this installed CLI, --deployment local misclassifies anonymous names
    // as cloud-local deployments. Use the exact verified anonymous selector in
    // the child environment, as in the existing disposable E2E runner.
    return command(process.execPath, [convexCli, ...args], { cwd: target.dir,
      env: { ...env, CONVEX_DEPLOYMENT: target.deployment } });
  }
  async function stop(target) {
    const child = target.child;
    if (!child) return;
    const signal = name => { try { process.kill(-child.pid, name); } catch {} };
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise(resolve => {
        const deadline = setTimeout(() => { signal('SIGKILL'); resolve(); }, 6000);
        child.once('exit', () => { clearTimeout(deadline); resolve(); });
        signal('SIGTERM');
      });
    }
    signal('SIGTERM');
    target.child = null;
  }
  async function boot(label) {
    stage = `${label}: bootstrap`;
    const target = { dir: await mkdtemp('/tmp/aigent-recovery-'), label };
    targets.push(target);
    await chmod(target.dir, 0o700);
    await mkdir(join(target.dir, 'convex'));
    await cp(join(root, 'package.json'), join(target.dir, 'package.json'));
    await cp(join(root, 'convex/schema.ts'), join(target.dir, 'convex/schema.ts'));
    await cp(join(root, 'convex/lib'), join(target.dir, 'convex/lib'), { recursive: true });
    await symlink(join(root, 'node_modules'), join(target.dir, 'node_modules'), 'dir');
    const child = target.child = spawn(process.execPath, [convexCli, 'dev', '--tail-logs', 'disable'], {
      cwd: target.dir, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const ready = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('Local synchronization timeout.')), 180000);
      function finish(error) {
        clearTimeout(timer); child.stdout.off('data', output); child.stderr.off('data', output); child.off('exit', exit);
        error ? reject(error) : resolve();
      }
      function output(chunk) { if (chunk.toString().includes('Convex functions ready')) finish(); }
      function exit() { finish(new Error('Owned local backend exited.')); }
      child.stdout.on('data', output); child.stderr.on('data', output); child.once('exit', exit);
    });
    // Consume provider output privately; never dump backend logs or credentials.
    const diagnostic = { typecheck: false, missingModule: false, portConflict: false, configuration: false };
    const classify = chunk => {
      const text = chunk.toString();
      diagnostic.typecheck ||= /error TS\d|TypeScript|typecheck failed/i.test(text);
      diagnostic.missingModule ||= /Cannot find module|Could not resolve|ENOENT/.test(text);
      diagnostic.portConflict ||= /EADDRINUSE|address already in use/i.test(text);
      diagnostic.configuration ||= /missing|environment variable|Required|configure/i.test(text);
    };
    child.stdout.on('data', classify); child.stderr.on('data', classify);
    target.diagnostic = diagnostic;
    await ready();
    const config = parseEnv(await readFile(join(target.dir, '.env.local'), 'utf8'));
    target.url = config.NEXT_PUBLIC_CONVEX_URL;
    assert.equal(new URL(target.url).hostname, '127.0.0.1');
    assert.ok(config.CONVEX_DEPLOYMENT.startsWith('anonymous:'));
    target.deployment = config.CONVEX_DEPLOYMENT;
    stage = `${label}: required local environment`;
    for (const [key, value] of Object.entries({ CLERK_JWT_ISSUER_DOMAIN: manifest.clerk.issuer,
      PLATFORM_HOSTNAME_SUFFIX: manifest.convex.hostnameSuffix, OWNER_HOSTNAME: new URL(manifest.vercel.ownerOrigin).hostname })) {
      await localCommand(target, ['env', 'set', key, value]);
    }
    const synced = ready();
    stage = `${label}: matching code synchronization`;
    await cp(join(root, 'convex'), join(target.dir, 'convex'), { recursive: true });
    await synced;
    stage = `${label}: empty target verification`;
    const { stdout, stderr } = await localCommand(target, ['data', 'businesses', '--format', 'json']);
    // This CLI emits no JSON for an empty table; its explicit empty-table
    // response goes to stderr even on successful exit.
    assert.equal(stdout.trim(), '');
    assert.match(stderr, /There are no documents in this table\./);
    evidence.targets.push({ label, url: target.url, deployment: config.CONVEX_DEPLOYMENT, initiallyEmpty: true, launcherPid: child.pid });
    console.log(`Recovery ${label}: verified new empty loopback target; owned launcher ${child.pid}.`);
    return target;
  }
  async function backup(target, path) {
    await localCommand(target, ['export', '--include-file-storage', '--path', path]);
    await chmod(path, 0o600);
  }
  async function restore(target, path) {
    // No replace/append/prod/default selector, including on a retry.
    await localCommand(target, ['import', path]);
  }
  async function validateHosted(target) {
    const businessId = business.businessId;
    assert.equal((await query(target, 'workspaces:get', { businessId }))._id, businessId);
    assert.ok((await query(target, 'workspaces:list', {})).some(row => row._id === businessId));
    await assert.rejects(query(target, 'workspaces:get', { businessId: foreign.businessId }), /unavailable to your account/);
    const draft = await query(target, 'sites:getDraft', { businessId });
    assert.equal(draft.hostname, hostname);
    assert.equal(draft.draft.description, 'Private next draft');
    const publicClient = new ConvexHttpClient(target.url, { logger: false });
    const site = await publicClient.query(makeFunctionReference('sites:resolveHostname'), { hostname });
    assert.equal(site.businessId, businessId);
    assert.equal(site.description, 'Synthetic review content');
    assert.equal(site.capabilities.forms, true);
    assert.equal((await query(target, 'capabilities:get', { businessId })).draft.forms, false);
    return draft;
  }
  try {
    const hosted = join(privateDir, 'hosted-review.zip');
    await command(process.execPath, [convexCli, 'export', '--deployment', manifest.convex.reference, '--include-file-storage', '--path', hosted]);
    await chmod(hosted, 0o600);
    stage = 'first new local target';
    const source = await boot('hosted-snapshot-restore');
    await restore(source, hosted);
    const draft = await validateHosted(source);
    evidence.hostedSnapshot = 'stable-business-membership-hostname-live-and-private-draft-passed';
    stage = 'synthetic local references and media';
    const businessId = business.businessId;
    const customerId = await mutate(source, 'customers:create', { businessId, name: 'Synthetic recovery customer', phone: '', email: '', notes: 'Recovery only' });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0n0AAAAASUVORK5CYII=', 'base64');
    async function upload() {
      const response = await fetch(`${draft.mediaBase}/media/upload?businessId=${businessId}`, {
        method: 'POST', headers: { Authorization: `Bearer ${await jwt()}`, 'Content-Type': 'image/png' }, body: png,
      });
      assert.equal(response.status, 201);
      return (await response.json()).mediaId;
    }
    const logoId = await upload(), privateId = await upload();
    const design = { ...draft.draft.design, logoId, logoAlt: 'Synthetic recovery image' };
    const capabilities = { commerce: false, appointments: false, forms: true };
    await mutate(source, 'capabilities:save', { businessId, capabilities });
    const preview = await mutate(source, 'capabilities:preview', { businessId });
    await mutate(source, 'capabilities:approve', { businessId, revision: preview.revision });
    const formId = await mutate(source, 'forms:save', { businessId, definition: { title: 'Synthetic recovery inquiry', description: '',
      fields: [{ id: 'message', label: 'Message', type: 'text', required: true, choices: [] }] } });
    await mutate(source, 'sites:saveDraft', { businessId, title: 'Recovery published', description: 'Recovery public', contact: '', design });
    await mutate(source, 'sites:publish', { businessId });
    const publicClient = new ConvexHttpClient(source.url, { logger: false });
    await publicClient.mutation(makeFunctionReference('forms:submit'), { businessId, hostname, formId, revision: 1, answers: [{ fieldId: 'message', value: 'Synthetic recovery link' }] });
    const inquiryId = (await query(source, 'forms:listSubmissions', { businessId, formId, paginationOpts: { cursor: null, numItems: 10 } })).page[0].submissionId;
    await mutate(source, 'customerHistory:change', { businessId, customerId, recordId: inquiryId, kind: 'inquiry', expectedVersion: 0, requestKey: 'recovery-link-0001' });
    await mutate(source, 'sites:saveDraft', { businessId, title: 'Recovery private next draft', description: 'Recovery private', contact: '', design: { ...design, logoId: privateId } });
    const archive = join(privateDir, 'synthetic-with-storage.zip');
    await backup(source, archive);
    await stop(source);
    stage = 'second new local target and storage restore';
    const recovered = await boot('media-and-reference-restore');
    await restore(recovered, archive);
    assert.equal((await query(recovered, 'workspaces:get', { businessId }))._id, businessId);
    assert.equal((await query(recovered, 'customers:get', { businessId, customerId }))._id, customerId);
    const links = await query(recovered, 'customerHistory:list', { businessId, customerId, paginationOpts: { cursor: null, numItems: 10 } });
    assert.equal(links.page[0].recordId, inquiryId);
    assert.equal(links.page[0].version, 1);
    const restoredDraft = await query(recovered, 'sites:getDraft', { businessId });
    assert.equal(restoredDraft.draft.title, 'Recovery private next draft');
    assert.equal(restoredDraft.draft.design.logoId, privateId);
    const publicRecovered = new ConvexHttpClient(recovered.url, { logger: false });
    const live = await publicRecovered.query(makeFunctionReference('sites:resolveHostname'), { hostname });
    assert.equal(live.title, 'Recovery published'); assert.equal(live.design.logoId, logoId);
    await assert.rejects(query(recovered, 'workspaces:get', { businessId: foreign.businessId }), /unavailable to your account/);
    const mediaBase = restoredDraft.mediaBase;
    for (const [id, visibility, status] of [[logoId, 'published', 200], [privateId, 'published', 404], [privateId, 'private', 200]]) {
      const response = await fetch(`${mediaBase}/media/${visibility}?businessId=${businessId}&mediaId=${id}&hostname=${hostname}`, {
        headers: visibility === 'private' ? { Authorization: `Bearer ${await jwt()}` } : {},
      });
      assert.equal(response.status, status);
      if (status === 200) assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
    }
    evidence.result = 'passed';
    evidence.syntheticRecovery = 'stable-IDs-membership-customer-inquiry-link-live-private-media-and-file-bytes-passed';
    console.log('PASS: hosted snapshot restored; second fresh local restore preserved IDs, membership, customer/inquiry links, public/private snapshots and actual image bytes.');
    return { ...evidence, targets: evidence.targets.map(({ launcherPid, ...target }) => target), cleanup: 'owned-local-processes-and-fixtures-removed', privateBackupRetention: 'retain-through-hosted-review-then-operator-removal' };
  } catch (error) {
    evidence.result = 'failed'; evidence.failedStage = stage;
    evidence.safeFailure = /Local synchronization timeout|Owned local backend exited|Preview operation failed/.test(error.message) ? error.message : error.name;
    evidence.diagnostics = targets.map(target => ({ label: target.label, diagnostic: target.diagnostic }));
    console.error(`Recovery drill failed at: ${stage}. Provider and session details withheld.`);
    throw new Error(`Recovery failed at ${stage}; private backups retained at ${privateDir}.`);
  } finally {
    for (const target of targets) { await stop(target); await rm(target.dir, { recursive: true, force: true }); }
    await writeFile(join(privateDir, 'record.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 });
    console.log(`Private recovery record retained at ${privateDir}; owned local targets removed.`);
  }
}
