import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { homeOutsideTemp, type TempDir } from '../../test/fixtures';
import { checkNotesFolder } from './notes-folder';

let root: TempDir;
let base: string;

beforeEach(() => {
  root = homeOutsideTemp('notes-folder');
  base = realpathSync(root.path);
});

afterEach(() => {
  root.cleanup();
});

it('takes a folder of its own and refuses one a session must not write', () => {
  const home = join(base, 'home');
  const checkout = join(home, 'work', 'app');
  for (const dir of [
    join(checkout, 'docs'),
    join(home, 'notes', 'app'),
    join(home, 'notes', '.git', 'hooks'),
    join(home, 'notes', '.claude', 'plans'),
    join(home, '.claude', 'skills'),
    join(home, 'data'),
  ])
    mkdirSync(dir, { recursive: true });
  symlinkSync(join(checkout, 'docs'), join(home, 'linked'));
  const rows: [string, string, string | RegExp][] = [
    ['a folder of its own', join(home, 'notes', 'app'), join(home, 'notes', 'app')],
    ['the same with ~', '~/notes/app', join(home, 'notes', 'app')],
    ['a relative path', 'notes/app', /not a full path/],
    ['a missing folder', '~/nowhere', /doesn't exist/],
    ['the home', '~', /holds your home/],
    ['a parent of the home', base, /holds your home/],
    ['a folder in a checkout', join(checkout, 'docs'), /a project's folder/],
    ['a folder holding a checkout', join(home, 'work'), /a project's folder/],
    ['a link into a checkout', join(home, 'linked'), /a project's folder/],
    ['a git folder', join(home, 'notes', '.git', 'hooks'), /inside a \.git folder/],
    [
      'a folder’s Claude config',
      join(home, 'notes', '.claude', 'plans'),
      /inside a \.claude folder/,
    ],
    ['the builder’s Claude config', join(home, '.claude', 'skills'), /may never read/],
    ['10db’s data', join(home, 'data'), /10db's data/],
  ];
  for (const [name, named, expected] of rows) {
    const check = checkNotesFolder(named, {
      home,
      checkouts: [checkout],
      worktreeRoot: join(home, 'worktrees'),
      dataDir: join(home, 'data'),
      sandboxRoots: [join(home, 'lanes')],
      configDirs: [],
    });
    const said = check.why ?? check.folder;
    if (typeof expected === 'string') expect.soft(said, name).toBe(expected);
    else expect.soft(check.why, name).toMatch(expected);
  }
});
