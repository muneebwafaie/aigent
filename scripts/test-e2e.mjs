import { mkdtemp, cp, symlink, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { parseEnv } from 'node:util';

// Every run owns a fresh local Convex deployment; never select a cloud or developer DB.
const root = resolve(import.meta.dirname, '..');
const fixture = await mkdtemp(join(tmpdir(), 'aigent-e2e-'));
let backend;
let runner;
async function cleanup() {
  runner?.kill('SIGTERM');
  backend?.kill('SIGTERM');
  if (backend && backend.exitCode === null) await new Promise(resolve => backend.once('exit', resolve));
  await rm(fixture, { recursive: true, force: true });
}
try {
  await cp(join(root, 'convex'), join(fixture, 'convex'), { recursive: true });
  await cp(join(root, 'package.json'), join(fixture, 'package.json'));
  await symlink(join(root, 'node_modules'), join(fixture, 'node_modules'), 'dir');
  backend = spawn(process.execPath, [join(root, 'node_modules/convex/bin/main.js'), 'dev'], {
    cwd: fixture, env: { ...process.env, CONVEX_AGENT_MODE: 'anonymous', CONVEX_DEPLOYMENT: '', CONVEX_DEPLOY_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Local Convex startup timed out')), 180_000);
    function output(chunk) {
      process.stdout.write(chunk);
      if (chunk.toString().includes('Convex functions ready')) { clearTimeout(timer); resolve(); }
    }
    backend.stdout.on('data', output); backend.stderr.on('data', output);
    backend.once('exit', code => { clearTimeout(timer); reject(new Error(`Convex exited: ${code}`)); });
  });
  const config = parseEnv(await readFile(join(fixture, '.env.local'), 'utf8'));
  const url = config.NEXT_PUBLIC_CONVEX_URL;
  if (!url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Tests require loopback Convex');
  runner = spawn(process.execPath, [join(root, 'node_modules/@playwright/test/cli.js'), 'test', ...process.argv.slice(2)], {
    cwd: root, stdio: 'inherit', env: { ...process.env, NEXT_PUBLIC_CONVEX_URL: url, CONVEX_E2E_URL: url },
  });
  process.exitCode = await new Promise(resolve => runner.once('exit', code => resolve(code ?? 1)));
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally { await cleanup(); }
