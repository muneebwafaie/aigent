// @vitest-environment node
import { mkdtemp, mkdir, cp, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const original = JSON.parse(await readFile(join(root, 'deployment/preview.json'), 'utf8'));

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'aigent-preview-alias-test-'));
  await cp(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
  await mkdir(join(dir, 'deployment'));
  await mkdir(join(dir, 'node_modules/@clerk'), { recursive: true });
  await symlink(join(root, 'node_modules/@clerk/backend'), join(dir, 'node_modules/@clerk/backend'));
  await mkdir(join(dir, 'node_modules/convex/bin'), { recursive: true });
  const target = structuredClone(original);
  target.testAliases.status = 'configured-awaiting-ready-deployment-and-alias-assignment';
  await writeFile(join(dir, 'deployment/preview.json'), JSON.stringify(target));
  const statePath = join(dir, 'provider.json');
  const state = { mode: '', writes: [] as string[], aliases: Object.fromEntries(target.testAliases.assignments.map((a: { hostname: string }) => [a.hostname, 'dpl_previous'])) };
  await writeFile(statePath, JSON.stringify(state));
  const cli = join(dir, 'provider.mjs');
  // Only provider process boundaries are simulated. The guarded command, metadata
  // validation, manifest journal and rollback decisions run without mocks.
  await writeFile(cli, `import {readFileSync,writeFileSync} from 'node:fs';
const file=${JSON.stringify(statePath)}, m=${JSON.stringify(target)}, s=JSON.parse(readFileSync(file)), args=process.argv.slice(2), url=new URL(args[1],'https://api.vercel.com');
const fail=n=>{console.error('Provider error ('+n+')');process.exit(1)};
if(url.searchParams.get('teamId')!==m.vercel.orgId||args[args.indexOf('--scope')+1]!==m.vercel.scope)fail(403);
const projectId=m.vercel.projectId, ownerId=m.vercel.orgId, id=m.vercel.deploymentId;
let result;
if(url.pathname.startsWith('/v9/projects/'))result={id:projectId,accountId:ownerId};
else if(url.pathname.startsWith('/v13/deployments/'))result={id,projectId,ownerId,target:s.mode==='production'?'production':null,readyState:'READY',url:new URL(m.vercel.ownerOrigin).hostname};
else if(url.pathname.startsWith('/v4/aliases/')){const alias=url.pathname.split('/').at(-1);if(s.mode==='forbidden')fail(403);if(!s.aliases[alias])fail(404);result={alias,uid:'alias_'+alias,projectId:s.mode==='foreign'?'foreign-project':projectId,deployment:{id:s.aliases[alias]}};}
else if(url.pathname.startsWith('/v2/deployments/')&&args.includes('--method')){let input='';for await(const c of process.stdin)input+=c;const {alias}=JSON.parse(input);s.writes.push(alias);if(s.mode==='partial'&&alias.includes('-b-')){writeFileSync(file,JSON.stringify(s));fail(409);}s.aliases[alias]=id;writeFileSync(file,JSON.stringify(s));result={alias};}
else fail(400);
console.log(JSON.stringify(result));`);
  await writeFile(join(dir, 'node_modules/convex/bin/main.js'), `const m=${JSON.stringify(target)},args=process.argv.slice(2);if(args[args.indexOf('--deployment')+1]!==m.convex.reference)process.exit(1);const v={AIGENT_ASSIGNED_PREVIEW:'1',AIGENT_PREVIEW_TEST_ALIASES:JSON.stringify(m.testAliases.assignments.map(({hostname,businessId})=>({hostname,businessId}))),OWNER_HOSTNAME:new URL(m.vercel.ownerOrigin).hostname,PLATFORM_HOSTNAME_SUFFIX:m.convex.hostnameSuffix};console.log(v[args[2]]);`);
  return { dir, statePath, state, run: () => spawnSync(process.execPath, [join(dir, 'scripts/alias-preview.mjs')], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV: 'test', AIGENT_VERCEL_CLI: cli } }) };
}

test('the alias command refuses foreign, forbidden and production metadata before any provider writes', async () => {
  const f = await fixture();
  try {
    for (const mode of ['foreign', 'forbidden', 'production']) {
      await writeFile(f.statePath, JSON.stringify({ ...f.state, mode }));
      expect(f.run().status).toBe(1);
      expect(JSON.parse(await readFile(f.statePath, 'utf8')).writes).toEqual([]);
    }
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});

test('retrying a partial alias assignment preserves the original rollback mappings', async () => {
  const f = await fixture();
  try {
    await writeFile(f.statePath, JSON.stringify({ ...f.state, mode: 'partial' }));
    expect(f.run().status).toBe(1);
    const journal = JSON.parse(await readFile(join(f.dir, 'deployment/preview.json'), 'utf8'));
    expect(journal.testAliases.status).toBe('partially-assigned-check-manifest-before-continuing');
    expect(journal.testAliases.assignments[0].providerAliasId).toBe('alias_aigent-test6-a-6686c4.vercel.app');
    const partial = JSON.parse(await readFile(f.statePath, 'utf8'));
    await writeFile(f.statePath, JSON.stringify({ ...partial, mode: '' }));
    const retry = f.run();
    expect(retry.status, retry.stderr).toBe(0);
    const completed = JSON.parse(await readFile(join(f.dir, 'deployment/preview.json'), 'utf8'));
    expect(completed.testAliases.previousMappings).toEqual(journal.testAliases.previousMappings);
    expect(completed.testAliases.status).toBe('aliases-assigned-awaiting-hostname-and-https-verification');
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});
