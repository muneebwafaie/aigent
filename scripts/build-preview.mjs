import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { assertPreviewTarget } from './preview-target.mjs';

try {
  const target = JSON.parse(await readFile(new URL('../deployment/preview.json', import.meta.url), 'utf8'));
  assertPreviewTarget(target);
  const env = process.env;
  const requireValue = (ok, message) => { if (!ok) throw new Error(message); };
  requireValue(env.VERCEL_ENV === 'preview' && env.AIGENT_ASSIGNED_PREVIEW === '1', 'This configuration builds only the isolated Vercel preview.');
  requireValue(env.VERCEL_PROJECT_ID === target.vercel.projectId && env.AIGENT_PREVIEW_ORG_ID === target.vercel.orgId, 'Vercel project/account does not match the isolated preview manifest.');
  requireValue(/^[a-z0-9-]+\.vercel\.app$/.test(env.VERCEL_URL ?? ''), 'Missing exact Vercel-assigned deployment hostname.');
  requireValue(!env.OWNER_ORIGIN || env.OWNER_ORIGIN === `https://${env.VERCEL_URL}`, 'OWNER_ORIGIN must match this exact deployment URL.');
  requireValue(env.NEXT_PUBLIC_CONVEX_URL === target.convex.url && target.convex.type === 'dev', 'Frontend must use the isolated development Convex deployment.');
  requireValue(env.CLERK_SECRET_KEY?.startsWith('sk_test_') && env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith('pk_test_'), 'Clerk development credentials are required.');
  const issuer = `https://${Buffer.from(env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY.slice(8), 'base64').toString().replace(/\$$/, '')}`;
  requireValue(issuer === target.clerk.issuer, 'Clerk issuer does not match the approved development application.');
  for (const key of ['CONVEX_DEPLOY_KEY', 'CONVEX_SELF_HOSTED_ADMIN_KEY', 'CONVEX_OVERRIDE_ACCESS_TOKEN']) requireValue(!env[key], `Remove provider administration credential ${key} from the frontend project.`);
  for (const key of Object.keys(env)) requireValue(!/^NEXT_PUBLIC_.*(?:SECRET|ADMIN|DEPLOY_KEY|TOKEN)/.test(key), `Administration credentials cannot be public: ${key}.`);
  console.log('Isolated preview environment validated.');
  if (!process.argv.includes('--check')) {
    const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'build'], { stdio: 'inherit' });
    process.exitCode = await new Promise(resolve => child.once('exit', code => resolve(code ?? 1)));
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
