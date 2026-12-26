import { execFile, spawn } from 'node:child_process';
import { promisify, parseEnv } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createClerkClient } from '@clerk/backend';

export const root = resolve(import.meta.dirname, '..');
export const manifest = JSON.parse(await readFile(resolve(root, 'deployment/preview.json'), 'utf8'));
export const exec = promisify(execFile);
export const convexCli = resolve(root, 'node_modules/convex/bin/main.js');
export const vercelCli = process.env.AIGENT_VERCEL_CLI;
export const safeEnv = { ...process.env };
// No inherited deployment selector, production credential, or agent registration.
for (const key of Object.keys(safeEnv)) {
  if (/^(CONVEX_|CLERK_|NEXT_PUBLIC_CLERK_|VERCEL_|OWNER_ORIGIN$)/.test(key)) delete safeEnv[key];
}
export async function command(bin, args, options = {}) {
  try { return await exec(bin, args, { cwd: root, env: safeEnv, maxBuffer: 8 * 1024 * 1024, timeout: 180000, ...options }); }
  catch { throw new Error(`Preview operation failed: ${args[0] === convexCli ? `Convex ${args[1]}` : args[0]}. Inspect the isolated provider project logs; command output was withheld to protect credentials.`); }
}
export async function vercel(args, options = {}) {
  if (!vercelCli) throw new Error('Set AIGENT_VERCEL_CLI to the authenticated Vercel CLI JavaScript entrypoint. No token argument is needed.');
  return command(process.execPath, [vercelCli, ...args, '--scope', manifest.vercel.scope], options);
}
export async function vercelJson(endpoint, body, method = body ? 'POST' : 'GET') {
  if (!vercelCli) throw new Error('Set AIGENT_VERCEL_CLI to the authenticated CLI entrypoint.');
  const args = [vercelCli, 'api', endpoint, '--scope', manifest.vercel.scope, '--raw'];
  if (body) args.push('--method', method, '--input', '-');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env: safeEnv, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errorOutput = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { errorOutput = (errorOutput + chunk).slice(-4000); });
    child.once('error', () => reject(new Error('Could not start Vercel CLI.')));
    child.once('exit', code => {
      if (code !== 0) {
        const status = /\((\d{3})\)/.exec(errorOutput)?.[1];
        return reject(new Error(`Vercel API operation failed${status ? ` (HTTP ${status})` : ''}; inspect the isolated project. Provider output was withheld.`));
      }
      try { resolve(JSON.parse(output)); } catch { reject(new Error('Unexpected Vercel metadata response.')); }
    });
    child.stdin.end(body ? JSON.stringify(body) : '');
  });
}
export async function credentials() {
  const { stdout } = await command('npx', ['--yes', 'clerk@latest', 'env', 'pull', '--app', manifest.clerk.applicationId, '--instance', manifest.clerk.instanceId, '--print']);
  const keys = parseEnv(stdout);
  const secretKey = keys.CLERK_SECRET_KEY;
  const publishableKey = keys.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (!secretKey?.startsWith('sk_test_') || !publishableKey?.startsWith('pk_test_')) throw new Error('Preview requires Clerk development keys.');
  const issuer = `https://${Buffer.from(publishableKey.slice(8), 'base64').toString().replace(/\$$/, '')}`;
  const clerk = createClerkClient({ secretKey, publishableKey });
  let instance;
  try { instance = await clerk.instance.get(); } catch { throw new Error('Could not verify the approved Clerk development instance.'); }
  if (instance.id !== manifest.clerk.instanceId || instance.environmentType !== 'development' || issuer !== manifest.clerk.issuer) throw new Error('Clerk development identity mismatch.');
  return { clerk, secretKey, publishableKey };
}
export async function operator(name, args, cwd) {
  const { stdout } = await command(process.execPath, [convexCli, 'run', name, JSON.stringify(args), '--deployment', manifest.convex.reference], { cwd });
  return stdout.trim() ? JSON.parse(stdout) : null;
}
