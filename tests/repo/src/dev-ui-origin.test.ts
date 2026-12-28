import { describe, expect, it } from 'vitest';
import { readRepoFile } from './workspace';

// The daemon accepts only the Tauri webview's origins unless a launcher opts a browser origin in, so
// each daemon a browser UI on Vite talks to sets TENDB_DEV_UI_ORIGIN to its origin: the port `pnpm dev`
// picked, or 1420.
describe('daemons a browser UI on Vite reaches', () => {
  /** The file without its comment lines, so a commented-out setting doesn't count. */
  const code = (path: string): string =>
    readRepoFile(path)
      .split('\n')
      .filter((line) => !/^\s*(#|\/\/)/.test(line))
      .join('\n');

  it.each([
    ['pnpm dev', 'scripts/dev.sh', '\\$TENDB_UI_PORT'],
    ['the live acceptance daemon', 'apps/daemon/scripts/live-acceptance.ts', '1420'],
  ])('%s opts the Vite origin in', (_name, path, port) => {
    const origin = `TENDB_DEV_UI_ORIGIN\\s*[:=]\\s*['"]?http://localhost:${port}\\b`;
    expect(code(path)).toMatch(new RegExp(origin));
  });
});
