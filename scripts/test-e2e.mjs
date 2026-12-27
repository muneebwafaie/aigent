import { mkdtemp, cp, symlink, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify, parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createClerkClient } from '@clerk/backend';

const exec = promisify(execFile);
const root = resolve(import.meta.dirname, '..');
const target = JSON.parse(await readFile(join(root, 'tests/clerk-development.json'), 'utf8'));
const fixture = await mkdtemp(join(tmpdir(), 'aigent-e2e-'));
const convexCli = join(root, 'node_modules/convex/bin/main.js');
const localEnv = { ...process.env, CONVEX_AGENT_MODE: 'anonymous', CONVEX_DEPLOYMENT: '', CONVEX_DEPLOY_KEY: '' };
for (const name of ['CONVEX_SELF_HOSTED_URL', 'CONVEX_SELF_HOSTED_ADMIN_KEY', 'CONVEX_OVERRIDE_ACCESS_TOKEN']) delete localEnv[name];
const createdUsers = [];
let backend;
let runner;
let clerk;
let cleanupPromise;
let interrupted = false;
const stopping = new WeakMap();

function checkRunning() {
  if (interrupted) throw new Error('End-to-end run interrupted; cleaning up its development resources.');
}

function cleanup() {
  return cleanupPromise ??= cleanResources();
}

function stopChild(child) {
  if (!child) return Promise.resolve();
  const signal = name => { try { return child === backend ? process.kill(-child.pid, name) : child.kill(name); } catch { return false; } };
  if (child.exitCode !== null || child.signalCode !== null) { if (child === backend) signal('SIGTERM'); return Promise.resolve(); }
  const pending = stopping.get(child);
  if (pending) return pending;
  const stopped = new Promise(resolve => {
    let escalation, deadline;
    function finish() {
      clearTimeout(escalation); clearTimeout(deadline);
      child.off('exit', finish);
      resolve();
    }
    // Subscribe before signaling. A signaled exit leaves exitCode null and sets signalCode.
    child.once('exit', finish);
    escalation = setTimeout(() => signal('SIGKILL'), 5000);
    deadline = setTimeout(() => {
      console.error(`Test subprocess ${child.pid} did not stop within six seconds; continuing resource cleanup.`);
      process.exitCode = 1;
      child.unref();
      child.stdout?.destroy(); child.stderr?.destroy();
      finish();
    }, 6000);
    if (!signal('SIGTERM')) finish();
  });
  stopping.set(child, stopped);
  return stopped;
}

async function cleanResources() {
  await Promise.all([stopChild(runner), stopChild(backend)]);
  if (clerk) {
    for (const id of createdUsers) {
      try { await clerk.users.deleteUser(id); }
      catch { console.error(`Could not remove dedicated Clerk test identity ${id}. Remove it from the development instance.`); process.exitCode = 1; }
    }
  }
  await rm(fixture, { recursive: true, force: true });
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  interrupted = true;
  void stopChild(runner); void stopChild(backend);
});

function forwardSafeLogs(stream, destination) {
  let pending = '';
  function flush(line) {
    // Provider helpers can log URLs containing short-lived browser credentials on teardown.
    destination.write(line.replace(/https?:\/\/[^\s"')]+/g, value => {
      try { const url = new URL(value); return url.hostname.includes('clerk.') && url.search ? `${url.origin}${url.pathname}?[query omitted]` : value; }
      catch { return '[invalid URL]'; }
    }).replace(/\b(?:pk|sk)_(?:test|live)_[A-Za-z0-9_-]+/g, '[key omitted]') + '\n');
  }
  stream.on('data', chunk => {
    pending += chunk.toString();
    const lines = pending.split('\n'); pending = lines.pop();
    for (const line of lines) flush(line);
  });
  stream.on('end', () => { if (pending) flush(pending); });
}

function ready() {
  checkRunning();
  if (backend.exitCode !== null || backend.signalCode !== null) return Promise.reject(new Error('Local Convex exited before synchronization.'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Local Convex startup timed out')), 180_000);
    function finish(error) {
      clearTimeout(timer);
      backend.stdout.off('data', output); backend.stderr.off('data', output); backend.off('exit', exited);
      error ? reject(error) : resolve();
    }
    function output(chunk) { if (chunk.toString().includes('Convex functions ready')) finish(); }
    function exited(code) { finish(new Error(`Local Convex exited: ${code}`)); }
    backend.stdout.on('data', output); backend.stderr.on('data', output); backend.once('exit', exited);
  });
}

async function operator(name, args) {
  const { stdout } = await exec(process.execPath, [convexCli, 'run', name, JSON.stringify(args)], { cwd: fixture, env: localEnv });
  return JSON.parse(stdout);
}

try {
  // Read credentials through the approved CLI, in memory. Never inspect existing env files,
  // print keys, change an app link, or allow this harness to select a production instance.
  let credentials = process.env;
  if (!credentials.CLERK_SECRET_KEY || !credentials.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) {
    try {
      const { stdout } = await exec('npx', ['-y', 'clerk@latest', 'env', 'pull', '--app', target.applicationId, '--instance', target.instanceId, '--print'], { cwd: root });
      credentials = parseEnv(stdout);
    } catch { throw new Error('Could not load the approved Clerk development keys. Authenticate the Clerk CLI from your terminal or supply development keys to this process.'); }
  }
  const secretKey = credentials.CLERK_SECRET_KEY;
  const publishableKey = credentials.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (!secretKey?.startsWith('sk_test_') || !publishableKey?.startsWith('pk_test_')) throw new Error('Tests require Clerk development keys.');
  clerk = createClerkClient({ secretKey, publishableKey });
  const instance = await clerk.instance.get();
  if (instance.environmentType !== 'development' || instance.id !== target.instanceId) throw new Error('Clerk keys do not belong to the approved development instance.');
  const frontend = Buffer.from(publishableKey.slice('pk_test_'.length), 'base64').toString().replace(/\$$/, '');
  if (`https://${frontend}` !== target.issuer) throw new Error('Clerk publishable key does not match the approved issuer.');
  checkRunning();

  // Bootstrap a fresh loopback backend before installing its required typed auth environment.
  // Only this generated fixture's env file is read; developer Convex state is never selected.
  await mkdir(join(fixture, 'convex'));
  await cp(join(root, 'convex/lib'), join(fixture, 'convex/lib'), { recursive: true });
  // Controlled server time is confined to this temporary deployment.
  await writeFile(join(fixture, 'convex/lib/appointmentClock.ts'), "import { query } from '../_generated/server';\nexport function appointmentNow() { return Date.parse('2030-01-07T03:30:00Z'); }\nexport const controlledNow = query({ args: {}, handler: () => appointmentNow() });\n");
  await cp(join(root, 'convex/schema.ts'), join(fixture, 'convex/schema.ts'));
  await cp(join(root, 'package.json'), join(fixture, 'package.json'));
  await symlink(join(root, 'node_modules'), join(fixture, 'node_modules'), 'dir');
  checkRunning();
  backend = spawn(process.execPath, [convexCli, 'dev'], { cwd: fixture, env: localEnv, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  console.log(`Isolated fixture ${fixture}; backend launcher PID ${backend.pid}.`);
  let backendLog = '';
  backend.stdout.on('data', chunk => { backendLog = (backendLog + chunk).slice(-16000); });
  backend.stderr.on('data', chunk => { backendLog = (backendLog + chunk).slice(-16000); });
  try { await ready(); } catch (error) { console.error(backendLog); throw error; }
  const config = parseEnv(await readFile(join(fixture, '.env.local'), 'utf8'));
  const url = config.NEXT_PUBLIC_CONVEX_URL;
  if (!url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Tests require loopback Convex');
  localEnv.CONVEX_DEPLOYMENT = config.CONVEX_DEPLOYMENT;
  await exec(process.execPath, [convexCli, 'env', 'set', 'CLERK_JWT_ISSUER_DOMAIN', target.issuer], { cwd: fixture, env: localEnv });
  await exec(process.execPath, [convexCli, 'env', 'set', 'PLATFORM_HOSTNAME_SUFFIX', 'localhost'], { cwd: fixture, env: localEnv });
  await exec(process.execPath, [convexCli, 'env', 'set', 'OWNER_HOSTNAME', 'localhost'], { cwd: fixture, env: localEnv });
  const synced = ready();
  await cp(join(root, 'convex'), join(fixture, 'convex'), { recursive: true, filter: source => !source.endsWith('/lib/appointmentClock.ts') });
  try { await synced; } catch (error) { console.error(backendLog); throw error; }
  // Keep checked-in API types in sync with the real isolated deployment's code generation.
  await cp(join(fixture, 'convex/_generated'), join(root, 'convex/_generated'), { recursive: true });
  console.log('Isolated local Convex is ready with the approved Clerk development issuer.');

  const runId = randomUUID().replaceAll('-', '').slice(0, 16);
  const identities = {};
  for (const role of ['a', 'b', 'outsider']) {
    const email = `aigent-e2e-${runId}-${role}+clerk_test@example.com`;
    const user = await clerk.users.createUser({ emailAddress: [email], skipPasswordRequirement: true });
    createdUsers.push(user.id);
    checkRunning();
    identities[role] = { id: user.id, email };
    if (role !== 'outsider') {
      identities[role].businessId = await operator('operators:provision', { provisioningKey: `e2e-${runId}-${role}`, name: role === 'a' ? 'Asha Clothing' : 'Bela Salon', issuer: target.issuer, subject: user.id });
    }
  }
  const statePath = join(fixture, 'identities.json');
  await writeFile(statePath, JSON.stringify(identities), { mode: 0o600 });
  checkRunning();
  runner = spawn(process.execPath, [join(root, 'node_modules/@playwright/test/cli.js'), 'test', ...process.argv.slice(2)], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: {
      ...process.env, NEXT_PUBLIC_CONVEX_URL: url, CONVEX_E2E_URL: url, CONVEX_E2E_PROJECT: fixture,
      CLERK_SECRET_KEY: secretKey, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: publishableKey, CLERK_PUBLISHABLE_KEY: publishableKey,
      CLERK_E2E_IDENTITIES: statePath, OWNER_ORIGIN: 'http://localhost:3000',
      // Private bearer links must not enter automatic failure-page snapshots.
      PLAYWRIGHT_NO_COPY_PROMPT: '1',
    },
  });
  console.log(`Playwright runner PID ${runner.pid}.`);
  forwardSafeLogs(runner.stdout, process.stdout);
  forwardSafeLogs(runner.stderr, process.stderr);
  process.exitCode = await new Promise(resolve => runner.once('exit', code => resolve(interrupted ? 130 : code ?? 1)));
} catch (error) {
  // SDK/process errors may contain request credentials; report only an actionable message.
  if (Array.isArray(error?.errors)) console.error('Clerk setup failed:', error.errors.map(item => `${item.code}: ${item.longMessage ?? item.message}`).join('; '));
  else console.error(error instanceof Error ? error.message : 'End-to-end setup failed');
  process.exitCode = interrupted ? 130 : 1;
} finally { await cleanup(); }
