import { readFileSync, globSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './workspace';

// vitest's `vi.waitFor` and `expect.poll` give up after 1 s unless told otherwise, and the daemon's
// tests run beside other lanes on a saturated Mac, where a real git or database step takes seconds.
// A daemon test that waits on one names its own deadline, so it never inherits the 1 s default.
// A passing wait returns as soon as its condition holds, so a long deadline costs nothing.

const daemonRoot = resolve(repoRoot, 'apps/daemon');
const WAIT_CALL = /\b(?:vi\s*\.\s*waitFor|vi\s*\.\s*waitUntil|expect\s*\.\s*poll)\s*\(/g;

/**
 * The call's top-level arguments (code only: comments dropped, strings kept whole), read from the
 * opening paren; null when the source is cut off before the call closes.
 */
function callArguments(text: string, open: number): string[] | null {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const char = text[i] ?? '';
    const next = text[i + 1];
    let code = char;
    if (char === '/' && next === '/') {
      i = text.indexOf('\n', i);
      if (i === -1) return null;
      code = '';
    } else if (char === '/' && next === '*') {
      i = text.indexOf('*/', i);
      if (i === -1) return null;
      i += 1;
      code = '';
    } else if (char === "'" || char === '"' || char === '`') {
      const from = i;
      for (i += 1; i < text.length && text[i] !== char; i += 1) {
        if (text[i] === '\\') i += 1;
      }
      code = text.slice(from, i + 1);
    } else if (char === '(' || char === '[' || char === '{') {
      depth += 1;
      if (depth === 1) code = '';
    } else if (char === ')' || char === ']' || char === '}') {
      depth -= 1;
      if (depth === 0) {
        return [...parts, current].map((part) => part.trim()).filter((part) => part !== '');
      }
    } else if (char === ',' && depth === 1) {
      parts.push(current);
      current = '';
      code = '';
    }
    current += code;
  }
  return null;
}

/** Each wait in `text` that sets no deadline, as `line N: the call's opening`. */
function waitsWithoutDeadline(text: string): string[] {
  const offenders: string[] = [];
  for (const match of text.matchAll(WAIT_CALL)) {
    const open = match.index + match[0].length - 1;
    const line = text.slice(0, match.index).split('\n').length;
    const args = callArguments(text, open);
    if (args === null) {
      offenders.push(`line ${String(line)}: ${match[0]} is not closed`);
      continue;
    }
    const options = args[1];
    // A number or a named constant is a deadline; an options object must carry a `timeout`.
    const hasDeadline =
      options !== undefined && (!options.startsWith('{') || /\btimeout\b/.test(options));
    if (!hasDeadline) offenders.push(`line ${String(line)}: ${match[0]}`);
  }
  return offenders;
}

describe('daemon waits', () => {
  it('flags a wait with no deadline and accepts one with a deadline', () => {
    const source = [
      'await vi.waitFor(() => rows().length === 1);',
      'await vi.waitFor(() => { expect(rows("a,b")).toHaveLength(1); }, { interval: 5 });',
      'await expect.poll(() => rows()).toBe(1);',
      'await vi.waitFor(() => { expect(rows()).toHaveLength(1); }, 20_000);',
      'await vi.waitFor(async () => { await x(); }, { timeout: 20_000, interval: 5 });',
      'await expect.poll(() => rows(), { timeout: 10_000 }).toBe(1);',
    ].join('\n');
    expect(waitsWithoutDeadline(source)).toEqual([
      'line 1: vi.waitFor(',
      'line 2: vi.waitFor(',
      'line 3: expect.poll(',
    ]);
  });

  it('no daemon test calls vi.waitFor or expect.poll without a timeout', () => {
    const offenders = globSync('**/*.ts', {
      cwd: daemonRoot,
      exclude: (name) => name === 'node_modules' || name === 'dist',
    }).flatMap((file) =>
      waitsWithoutDeadline(readFileSync(resolve(daemonRoot, file), 'utf8')).map(
        (offender) => `${relative(repoRoot, resolve(daemonRoot, file))} ${offender}`,
      ),
    );
    expect(offenders).toEqual([]);
  });
});
