import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from '../../test/fixtures';
import { applyHeldEdits, heldEditOf, type HeldEdit } from './held-edits';

// The edits refused while the builder chose a new branch are made in its worktree by the daemon, outside any
// sandbox. Real files and links.

let dir: ReturnType<typeof tempDir>;
let checkout: string;
let worktree: string;

beforeEach(() => {
  dir = tempDir('held-edits');
  checkout = join(dir.path, 'checkout');
  worktree = join(dir.path, 'worktree');
  mkdirSync(checkout);
  mkdirSync(worktree);
});
afterEach(() => {
  dir.cleanup();
});

/** The same file in the checkout and, unless it differs there, in the worktree. */
function both(name: string, text: string, inWorktree = text): void {
  writeFileSync(join(checkout, name), text);
  writeFileSync(join(worktree, name), inWorktree);
}

const held = (toolName: string, file_path: string, input: object = {}): HeldEdit => {
  const edit = heldEditOf({ toolName, input: { file_path, ...input }, cwd: checkout }, checkout);
  if (edit === null) throw new Error(`${toolName} was not held`);
  return edit;
};
const edit = (file: string, old_string: string, new_string: string): HeldEdit =>
  held('Edit', file, { old_string, new_string });
const write = (file: string, content: string): HeldEdit => held('Write', file, { content });
const read = (root: string, name: string): string => readFileSync(join(root, name), 'utf8');

describe('making a session’s held edits in its new worktree', () => {
  it('makes edits and writes in order, in the worktree only, as the edit tool would', () => {
    // The worktree starts from a newer base: the line the edit names is still there.
    both('a.txt', 'one\ntwo\n', 'zero\none\ntwo\n');
    both('b.txt', 'old\n');
    // The new text holds the old one, and the file already holds the new text once: nothing here is made yet.
    both('count.txt', 'a = count\nb = count + 1\n');
    const edits = [
      edit('a.txt', 'two\n', 'two\nthree\n'),
      write(join(checkout, 'b.txt'), 'new\n'),
      write('sub/c.txt', 'made\n'),
      edit('sub/c.txt', 'made', 'made here'),
      held('Edit', 'count.txt', {
        old_string: 'count',
        new_string: 'count + 1',
        replace_all: true,
      }),
    ];
    const made = { made: ['a.txt', 'b.txt', 'sub/c.txt', 'count.txt'], left: [] };

    expect(applyHeldEdits(edits, { checkout, worktree })).toEqual(made);
    expect(read(worktree, 'a.txt')).toBe('zero\none\ntwo\nthree\n');
    expect(read(worktree, 'b.txt')).toBe('new\n');
    expect(read(worktree, 'sub/c.txt')).toBe('made here\n');
    expect(read(worktree, 'count.txt')).toBe('a = count + 1\nb = count + 1 + 1\n');
    expect(read(checkout, 'a.txt')).toBe('one\ntwo\n');
    expect(read(checkout, 'b.txt')).toBe('old\n');
  });

  it('leaves to the agent what would overwrite other work, leave the worktree or touch git state', () => {
    both('moved.txt', 'before\n', 'rewritten\n');
    both('twice.txt', 'x\nx\n');
    both('half.txt', 'p\n');
    mkdirSync(join(dir.path, 'outside'));
    symlinkSync(join(dir.path, 'outside'), join(worktree, 'link'));
    const edits = [
      write('moved.txt', 'mine\n'),
      edit('twice.txt', 'x', 'y'),
      // A file is made whole or not at all; a Codex patch reaches the guard as a path alone.
      edit('half.txt', 'p', 'q'),
      held('Edit', 'half.txt'),
      write('link/escaped.txt', 'out\n'),
      write('.git/hooks/pre-commit', 'run\n'),
      write('.claude/settings.json', '{}\n'),
      write(join(dir.path, 'elsewhere.txt'), 'far\n'),
    ];

    expect(applyHeldEdits(edits, { checkout, worktree })).toEqual({
      made: [],
      left: [
        'moved.txt',
        'twice.txt',
        'half.txt',
        'link/escaped.txt',
        '.git/hooks/pre-commit',
        '.claude/settings.json',
        join(dir.path, 'elsewhere.txt'),
      ],
    });
    expect(read(worktree, 'moved.txt')).toBe('rewritten\n');
    expect(read(worktree, 'half.txt')).toBe('p\n');
    for (const path of [
      'outside/escaped.txt',
      'worktree/.git',
      'worktree/.claude',
      'elsewhere.txt',
    ])
      expect(() => readFileSync(join(dir.path, path))).toThrow('ENOENT');
  });
});
