import { build } from 'esbuild';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { routerBuild } from './router-build.ts';

// Builds the review shell's three files from `src/shell/` into one module of strings, with the build they are part of
// (`router-build.ts`), which the Worker imports as `10db:shell-assets`. Run directly, it writes `dist/shell/assets.js`, where `wrangler.jsonc`'s
// alias points for a deploy; the stand-in builds it in memory instead.

const ROUTER = fileURLToPath(new URL('..', import.meta.url));
const SHELL = join(ROUTER, 'src', 'shell');
const REVIEW_FRAGMENT = fileURLToPath(
  new URL('../../../packages/contracts/src/review-fragment.ts', import.meta.url),
);
export const SHELL_ASSETS_FILE = join(ROUTER, 'dist', 'shell', 'assets.js');

/** The three files as a module's exports. */
export async function buildShell(): Promise<string> {
  const [html, css, client] = await Promise.all([
    readFile(join(SHELL, 'shell.html'), 'utf8'),
    readFile(join(SHELL, 'shell.css'), 'utf8'),
    build({
      entryPoints: [join(SHELL, 'client.ts')],
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      alias: { '@10db/contracts': REVIEW_FRAGMENT },
      write: false,
      logLevel: 'silent',
    }),
  ]);
  const js = client.outputFiles[0]?.text ?? '';
  return [
    `export const SHELL_HTML = ${JSON.stringify(html)};`,
    `export const SHELL_CSS = ${JSON.stringify(css)};`,
    `export const SHELL_JS = ${JSON.stringify(js)};`,
    '',
  ].join('\n');
}

export async function buildShellModule(): Promise<string> {
  const shell = await buildShell();
  return `${shell}export const ROUTER_BUILD = ${JSON.stringify(await routerBuild(shell))};\n`;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = await buildShellModule();
  await mkdir(dirname(SHELL_ASSETS_FILE), { recursive: true });
  await writeFile(`${SHELL_ASSETS_FILE}.tmp`, text);
  await rename(`${SHELL_ASSETS_FILE}.tmp`, SHELL_ASSETS_FILE);
  process.stdout.write(`${SHELL_ASSETS_FILE}\n`);
}
