import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { buildShellModule, SHELL_ASSETS_FILE } from './build-shell.ts';

// Deploys the review router to a Cloudflare account used for nothing else:
//   node apps/router/scripts/deploy.ts --account <id> --domain <name> [--rotate LABEL_KEY|SESSION_KEY|SETUP_KEY]
//   node apps/router/scripts/deploy.ts --account <id> --domain <name> --update
// The deploy token is read from the login Keychain (service `cloudflare-review`, account `api-token`), or with
// `--update`, which `.github/workflows/review-router.yml` runs, from CLOUDFLARE_API_TOKEN. It reaches only the
// `wrangler` child's environment and this script's own API calls; it is never printed or written. `--update`
// only redeploys a router that is already set up: its log is public, so it makes and prints no key.
// This is the only code in the repo that reads a Cloudflare API token. Setup:
// `docs/review-router-setup.md`.

class DeployError extends Error {
  override name = 'DeployError';
}

const ROUTER = fileURLToPath(new URL('..', import.meta.url));
const KEYCHAIN_SERVICE = 'cloudflare-review';
const KEYS = ['LABEL_KEY', 'SESSION_KEY', 'SETUP_KEY'] as const;
type Key = (typeof KEYS)[number];
const ROTATE_WARNING: Record<Key, string> = {
  LABEL_KEY:
    'Rotating LABEL_KEY ends every review link and every Mac’s connection: each Mac connects again.',
  SESSION_KEY: 'Rotating SESSION_KEY signs every reviewer out.',
  SETUP_KEY: 'Rotating SETUP_KEY: the old setup key stops working; the new one is printed below.',
};

const Args = z.object({
  account: z.string().regex(/^[0-9a-f]{32}$/, '--account takes the 32-character account id'),
  domain: z
    .string()
    .regex(
      /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
      '--domain takes a name like example.com',
    ),
  rotate: z.enum(KEYS).optional(),
  update: z.boolean().default(false),
});

const execFileAsync = promisify(execFile);

/** A token from the login Keychain, or null when the item is not there (`security` exits 44). */
async function keychainToken(account: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('security', [
      'find-generic-password',
      '-s',
      KEYCHAIN_SERVICE,
      '-a',
      account,
      '-w',
    ]);
    const token = stdout.trim();
    return token === '' ? null : token;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 44) return null;
    throw new DeployError(`Couldn’t read ${KEYCHAIN_SERVICE}/${account} from the login Keychain.`);
  }
}

const Envelope = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })).default([]),
  result: z.unknown(),
});

async function api(
  token: string,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<unknown> {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const parsed = Envelope.safeParse(await response.json().catch(() => null));
  if (!parsed.success || !parsed.data.success) {
    const errors = parsed.success
      ? parsed.data.errors.map((e) => `${String(e.code)} ${e.message}`).join('; ')
      : 'no JSON';
    throw new DeployError(
      `${method} ${path.split('?')[0] ?? path} answered ${String(response.status)}: ${errors}`,
    );
  }
  return parsed.data.result;
}

const Zones = z.array(z.object({ id: z.string().regex(/^[0-9a-f]{32}$/), name: z.string() }));
const Records = z.array(
  z.object({ type: z.string(), content: z.string(), proxied: z.boolean().optional() }),
);

/** The proxied record a Worker route needs on a host with no origin (`AAAA 100::`), made when missing. */
async function ensureRecord(token: string, zoneId: string, name: string): Promise<void> {
  const found = Records.parse(
    await api(token, 'GET', `/zones/${zoneId}/dns_records?name.exact=${encodeURIComponent(name)}`),
  );
  if (found.length === 0) {
    await api(token, 'POST', `/zones/${zoneId}/dns_records`, {
      type: 'AAAA',
      name,
      content: '100::',
      proxied: true,
      ttl: 1,
      comment: '10db review router',
    });
    process.stdout.write(`Made the DNS record ${name} (AAAA 100::, proxied).\n`);
  } else if (!found.some((record) => record.proxied === true)) {
    throw new DeployError(
      `${name} has a DNS record that isn’t proxied; proxy it or delete it, then deploy again.`,
    );
  }
}

/**
 * Runs the router's pinned `wrangler` with the token in its environment only. Its stdout is shown, or
 * resolved when `capture` is set.
 */
function wrangler(
  token: string,
  account: string,
  args: string[],
  options: { stdin?: string; capture?: boolean } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', ['exec', 'wrangler', ...args], {
      cwd: ROUTER,
      env: {
        ...process.env,
        CLOUDFLARE_API_TOKEN: token,
        CLOUDFLARE_ACCOUNT_ID: account,
        WRANGLER_SEND_METRICS: 'false',
        WRANGLER_WRITE_LOGS: 'false',
        WRANGLER_LOG_SANITIZE: 'true',
      },
      // No pipe when there is nothing to send: a child that exits without reading one breaks the write.
      stdio: [
        options.stdin === undefined ? 'ignore' : 'pipe',
        options.capture === true ? 'pipe' : 'inherit',
        'inherit',
      ],
    });
    let out = '';
    let unread = false;
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 && !unread) resolve(out);
      else
        reject(
          new DeployError(
            `wrangler ${args[0] ?? ''} ${args[1] ?? ''} exited ${String(code)}${unread ? ' without reading its input' : ''}`,
          ),
        );
    });
    // Its exit code, on close, says why.
    child.stdin?.on('error', () => (unread = true));
    child.stdin?.end(options.stdin);
  });
}

const SecretList = z.array(z.object({ name: z.string() }));

async function secretNames(token: string, account: string): Promise<Set<string>> {
  const listed = await wrangler(token, account, ['secret', 'list', '--format', 'json'], {
    capture: true,
  });
  // wrangler may print a banner before the JSON.
  const secrets = SecretList.parse(JSON.parse(listed.slice(listed.indexOf('['))));
  return new Set(secrets.map((secret) => secret.name));
}

/** A Worker can upload cleanly and still fail every request; its control host answers 401 to a stranger. */
async function expectAnswer(domain: string): Promise<void> {
  let last = 'no answer';
  for (let tries = 0; tries < 6; tries += 1) {
    if (tries > 0) await delay(5_000);
    try {
      const { status } = await fetch(`https://control.${domain}/`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (status === 401) return;
      last = String(status);
    } catch {
      last = 'no answer';
    }
  }
  throw new DeployError(`The router was deployed, but its control host gives ${last}, not 401.`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      account: { type: 'string' },
      domain: { type: 'string' },
      rotate: { type: 'string' },
      update: { type: 'boolean' },
    },
  });
  const args = Args.safeParse(values);
  if (!args.success)
    throw new DeployError(args.error.issues.map((issue) => issue.message).join('\n'));
  const { account, domain, rotate, update } = args.data;
  if (update && rotate !== undefined)
    throw new DeployError('--update keeps every key; run --rotate from a Mac.');

  const token = update
    ? (z.string().min(1).safeParse(process.env['CLOUDFLARE_API_TOKEN']).data ?? null)
    : await keychainToken('api-token');
  if (token === null)
    throw new DeployError(
      update
        ? 'No deploy token: --update reads it from CLOUDFLARE_API_TOKEN.'
        : `No deploy token: store it as ${KEYCHAIN_SERVICE}/api-token (docs/review-router-setup.md).`,
    );
  if (update) {
    const present = await secretNames(token, account);
    const missing = [...KEYS, 'CF_API_TOKEN'].filter((name) => !present.has(name));
    if (missing.length > 0)
      throw new DeployError(
        `This router isn’t set up yet: it has no ${missing.join(', ')}. Deploy it once from a Mac (docs/review-router-setup.md).`,
      );
  }

  const zones = Zones.parse(
    await api(token, 'GET', `/zones?name=${encodeURIComponent(domain)}&account.id=${account}`),
  );
  const zone = zones.find((candidate) => candidate.name === domain);
  if (zone === undefined)
    throw new DeployError(
      `${domain} is not a zone in account ${account}, or the token can’t see it.`,
    );
  await ensureRecord(token, zone.id, `*.${domain}`);
  await ensureRecord(token, zone.id, `control.${domain}`);

  await mkdir(dirname(SHELL_ASSETS_FILE), { recursive: true });
  await writeFile(SHELL_ASSETS_FILE, await buildShellModule());
  // The one route, and no other: a route that carves the tunnel's name out lets a request past the router.
  await wrangler(token, account, [
    'deploy',
    '--route',
    `*.${domain}/*`,
    '--var',
    `DOMAIN:${domain}`,
    '--var',
    `CF_ACCOUNT_ID:${account}`,
    '--var',
    `CF_ZONE_ID:${zone.id}`,
  ]);
  if (update) {
    await expectAnswer(domain);
    process.stdout.write('The router is updated and answers.\n');
    return;
  }

  const routerToken = await keychainToken('router-token');
  const present = await secretNames(token, account);
  const secrets: Record<string, string> = {};
  for (const key of KEYS) {
    if (rotate === key) process.stdout.write(`${ROTATE_WARNING[key]}\n`);
    if (rotate === key || !present.has(key)) secrets[key] = randomBytes(32).toString('base64url');
  }
  // With no narrow token here, the one the Worker holds stays: the deploy token would widen it.
  const keepsToken = routerToken === null && present.has('CF_API_TOKEN');
  if (keepsToken) {
    process.stdout.write(
      'No narrow token is stored here (cloudflare-review/router-token), so the link service keeps the one it has.\n',
    );
  } else if (routerToken === null) {
    process.stdout.write(
      'Warning: no narrow token is stored (cloudflare-review/router-token), so the link service gets the deploy token,\n' +
        'which can also change the Workers in this account. Follow step 4 of docs/review-router-setup.md, then run this again.\n',
    );
  }
  if (!keepsToken) secrets['CF_API_TOKEN'] = routerToken ?? token;
  if (Object.keys(secrets).length > 0)
    await wrangler(token, account, ['secret', 'bulk'], { stdin: JSON.stringify(secrets) });

  const setupKey = secrets['SETUP_KEY'];
  if (setupKey !== undefined) {
    process.stdout.write(
      `\nThe setup key, shown only now; paste it into Connect This Mac:\n${setupKey}\n`,
    );
  }
  process.stdout.write(`\nThe router’s address: https://control.${domain}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof DeployError ? error.message : String(error)}\n`);
  process.exit(1);
});
