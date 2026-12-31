import type { RouterBuild } from '@10db/contracts';
import { build } from 'esbuild';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// What a router built from this checkout is, so 10db can tell a deployed one that is older. It is worked out
// from the code, never a number someone raises.

const ROUTER = fileURLToPath(new URL('..', import.meta.url));
const execFileAsync = promisify(execFile);

/**
 * The router's own code, minified so a comment changes nothing. The contracts and zod stay out: the Worker
 * imports the whole contracts package, which most changes to 10db touch, and a digest over it would call a
 * router old after almost every one.
 */
async function ownCode(): Promise<string> {
  const result = await build({
    entryPoints: [join(ROUTER, 'src', 'worker.ts')],
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2024',
    external: ['cloudflare:*', '10db:shell-assets', '@10db/contracts', 'zod'],
    write: false,
    logLevel: 'silent',
  });
  const [output] = result.outputFiles;
  if (output === undefined) throw new Error('esbuild wrote no router code');
  return output.text;
}

/** The head commit's time; 0 in a source tree with no git, which then counts as the oldest. */
async function committedAt(): Promise<number> {
  try {
    const { stdout } = await execFileAsync('git', ['show', '-s', '--format=%ct', 'HEAD'], {
      cwd: ROUTER,
    });
    const seconds = Number(stdout.trim());
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
  } catch {
    return 0;
  }
}

/** `shell` is the built reviewer's page. */
export async function routerBuild(shell: string): Promise<RouterBuild> {
  const [code, time] = await Promise.all([ownCode(), committedAt()]);
  return {
    digest: createHash('sha256')
      .update(JSON.stringify([shell, code]))
      .digest('hex'),
    committedAt: time,
  };
}
