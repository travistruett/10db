import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, inject } from 'vitest';

// Every Vitest project lists this first in its setupFiles.
//
// Git exports GIT_DIR, GIT_INDEX_FILE, GIT_PREFIX and more to its hooks, and the pre-push hook runs
// these tests. A test that spawned git with them inherited would act on the contributor's
// checkout instead of its temporary repository. Every GIT_* variable goes, with no allowlist: no
// test needs one from outside, and any of them (GIT_EDITOR, GIT_SSH_COMMAND, GIT_TRACE) would make
// a test's git behave differently on one machine than on another.
for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) Reflect.deleteProperty(process.env, name);
}

// macOS reaches its temp folder through a link (`/var` to `/private/var`), and git, a shell and the
// daemon answer with the real path, so a test makes its temp folders under the real one. Where the
// temp folder is no link, nothing changes.
const realTemp = realpathSync(tmpdir());
if (realTemp !== tmpdir()) process.env['TMPDIR'] = realTemp;

// Nor may a test read or write the contributor's own config: their signing, hooksPath or identity
// would reach every commit a test makes. An empty global file, rather than /dev/null, lets a test
// that runs `git config --global` succeed without touching anything real.
// Other runs can clean system temp directories. Use this checkout and keep concurrent runs apart.
const sharedRoot = inject('gitConfigRoot');
const runsDir =
  sharedRoot ?? join(import.meta.dirname, '..', 'node_modules', '.cache', '10db-tests');
mkdirSync(runsDir, { recursive: true });
const configDir = mkdtempSync(join(runsDir, 'git-config-'));
const globalConfig = join(configDir, 'gitconfig');
writeFileSync(globalConfig, '');
process.env['GIT_CONFIG_NOSYSTEM'] = '1';
process.env['GIT_CONFIG_GLOBAL'] = globalConfig;
// Git also reads a default excludes file, `$XDG_CONFIG_HOME/git/ignore` (`~/.config/git/ignore` when that
// is unset), whatever GIT_CONFIG_GLOBAL says. Claude Code writes `**/.claude/.cc-writes/` there, so a
// contributor's ignore rules would change what a test's git stages. The private config dir has no `git/`
// folder, and the daemon's git, which drops GIT_CONFIG_COUNT and its pairs, inherits this variable.
process.env['XDG_CONFIG_HOME'] = configDir;

afterAll(() => {
  rmSync(configDir, { recursive: true, force: true });
  // A cached setup can leave the next suite pointing here. Leave it an empty config and no XDG
  // overrides, even if the suite changed them. Project teardown removes the directory for good.
  if (sharedRoot !== undefined) {
    mkdirSync(configDir, { mode: 0o700 });
    writeFileSync(globalConfig, '');
  }
});
