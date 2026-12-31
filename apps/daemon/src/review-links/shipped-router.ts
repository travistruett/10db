import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { RouterBuild } from '@10db/contracts';

/** Written beside `daemon.mjs` by `scripts/build.ts`: the router a deploy of the same checkout would send. */
const ROUTER_BUILD_FILE = 'router-build.json';
const PRINT_LIMIT_MS = 30_000;

const execFileAsync = promisify(execFile);

/**
 * The router this 10db was built with. The bundle reads the file beside itself; a run from source, which has
 * none, asks the router's own script, so it follows the checkout as it is edited.
 */
export async function shippedRouterBuild(): Promise<RouterBuild> {
  if (!import.meta.filename.endsWith('.ts')) {
    const text = await readFile(join(import.meta.dirname, ROUTER_BUILD_FILE), 'utf8');
    return RouterBuild.parse(JSON.parse(text));
  }
  const script = join(import.meta.dirname, '../../../router/scripts/print-router-build.ts');
  const { stdout } = await execFileAsync(process.execPath, [script], { timeout: PRINT_LIMIT_MS });
  return RouterBuild.parse(JSON.parse(stdout));
}

/**
 * Whether the deployed router is older than `shipped`. One that reports no build was deployed before routers
 * did. Of two that differ, the one from the earlier commit is older, so a router deployed from a newer checkout
 * than this 10db's is not, nor is one from the same commit, whose order can't be told.
 */
export function routerIsOlder(deployed: RouterBuild | null, shipped: RouterBuild): boolean {
  if (deployed === null) return true;
  return deployed.digest !== shipped.digest && deployed.committedAt < shipped.committedAt;
}
