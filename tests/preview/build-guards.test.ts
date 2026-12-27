// @vitest-environment node
import { mkdtemp, mkdir, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const manifest = JSON.parse(await readFile(join(root, 'deployment/preview.json'), 'utf8'));
const valid = {
  VERCEL_ENV: 'preview', AIGENT_ASSIGNED_PREVIEW: '1', VERCEL_PROJECT_ID: manifest.vercel.projectId,
  AIGENT_PREVIEW_ORG_ID: manifest.vercel.orgId, VERCEL_URL: 'new-review-deployment.vercel.app',
  NEXT_PUBLIC_CONVEX_URL: manifest.convex.url, CLERK_SECRET_KEY: 'sk_test_synthetic',
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from(`${new URL(manifest.clerk.issuer).hostname}$`).toString('base64')}`,
};

function check(overrides: Record<string, string | undefined> = {}, cwd = root) {
  return spawnSync(process.execPath, [join(cwd, 'scripts/build-preview.mjs'), '--check'], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV: 'test', ...valid, ...overrides } });
}

test('the guarded preview build accepts the pinned environment and rejects unsafe configurations', () => {
  expect(check().status).toBe(0);
  for (const override of [
    { VERCEL_ENV: 'production' }, { AIGENT_ASSIGNED_PREVIEW: '0' }, { VERCEL_PROJECT_ID: 'foreign-project' },
    { AIGENT_PREVIEW_ORG_ID: 'foreign-account' }, { NEXT_PUBLIC_CONVEX_URL: 'https://foreign.convex.cloud' },
    { OWNER_ORIGIN: 'https://aigent-test6-a-6686c4.vercel.app' }, { CLERK_SECRET_KEY: 'sk_live_synthetic' },
    { CONVEX_DEPLOY_KEY: 'synthetic' }, { NEXT_PUBLIC_ADMIN_TOKEN: 'synthetic' },
    { VERCEL_URL: 'nested.deployment.vercel.app' },
  ]) expect(check(override).status).toBe(1);
});

test('changing both the manifest and environment cannot redirect the guarded deploy to a foreign project', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aigent-preview-guards-'));
  try {
    await mkdir(join(dir, 'scripts'));
    await mkdir(join(dir, 'deployment'));
    await cp(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
    const foreign = structuredClone(manifest);
    foreign.vercel.projectId = 'foreign-project';
    await writeFile(join(dir, 'deployment/preview.json'), JSON.stringify(foreign));
    expect(check({ VERCEL_PROJECT_ID: 'foreign-project' }, dir).status).toBe(1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the guarded preview build rejects broad, duplicated or owner-login test aliases', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aigent-preview-guards-'));
  try {
    await mkdir(join(dir, 'deployment'));
    await cp(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
    for (const hostname of ['*.vercel.app', 'foreign.vercel.app', 'https://aigent-test6-a-6686c4.vercel.app', manifest.testAliases.assignments[1].hostname, 'new-review-deployment.vercel.app']) {
      const changed = structuredClone(manifest);
      changed.testAliases.assignments[0].hostname = hostname;
      await writeFile(join(dir, 'deployment/preview.json'), JSON.stringify(changed));
      expect(check({}, dir).status).toBe(1);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
