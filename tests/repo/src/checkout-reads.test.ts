import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './workspace';

/** The `node:fs` calls that open a file by its path. */
const BY_PATH_OPENERS = new Set([
  'readFileSync',
  'readFile',
  'openSync',
  'open',
  'createReadStream',
]);

/** 10db's by-path readers, which follow a linked folder on the way; their `-In` variants open by `openInRoot`. */
const BY_PATH_READERS = new Set(['readRepoFileBytes', 'readRepoConfigFile']);

const FS_MODULE = String.raw`'(?:node:)?fs(?:/promises)?'`;
const NAMED_FS_IMPORT = new RegExp(
  String.raw`import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*${FS_MODULE}`,
  'g',
);
const WHOLE_FS_IMPORT = new RegExp(
  String.raw`import\s+(?:\*\s+as\s+\w+|\w+)\s*(?:,\s*\{[^}]*\})?\s*from\s*${FS_MODULE}`,
);
const NAMED_IMPORT = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'[^']*'/g;

/** The names a named-import list brings in, by their exported name. */
const importedNames = (list: string): string[] =>
  list
    .split(',')
    .map(
      (part) =>
        part
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/)[0] ?? '',
    )
    .filter((name) => name !== '');

/** Whether `source` can open a file by its path: a by-path `node:fs` call, all of `node:fs`, or 10db's by-path reader. */
function opensByPath(source: string): boolean {
  if (WHOLE_FS_IMPORT.test(source)) return true;
  for (const match of source.matchAll(NAMED_FS_IMPORT))
    if (importedNames(match[1] ?? '').some((name) => BY_PATH_OPENERS.has(name))) return true;
  for (const match of source.matchAll(NAMED_IMPORT))
    if (importedNames(match[1] ?? '').some((name) => BY_PATH_READERS.has(name))) return true;
  return false;
}

// Why a module may open by path. None of these reads a file a lane can write, or swap a folder above.
const DATA_DIR = "reads the daemon's own data folder, which no lane can write";
const BUILDER_HOME =
  "reads the builder's own files in their home or an account's config folder, outside every checkout";
const BUNDLE = "reads a file shipped inside 10db's own app bundle or package";
const BUILDER_PICKED = 'reads a file the builder picked in the app, not one a lane named';
const DESCRIPTOR_ONLY =
  'opens by openInRoot or a descriptor; its by-path call reads that descriptor';
const FAKE = 'a fake or test support module, never part of a real run';
const FILES_ROOT =
  'reads a file 10db made, mode 0600, in its sandbox files root, whose folders no lane can write';
const GIT_DIR = "reads git's own files under .git, which no lane can write";
const WRITE_ONLY = 'opens by path only to create or append to a file of its own, never to read one';

/**
 * Daemon modules that open a file by its path, each with why. A file a checkout holds is read with
 * `readRepoFileBytesIn`, `readRepoConfigFileIn` or `readRepoBytesIn` (sessions), which open it by
 * `openInRoot`, so a folder a lane swaps for a link is refused at the open itself.
 */
const BY_PATH: Record<string, string> = {
  'agent-skill/install.ts': "reads the VERSION of 10db's skill installed in the builder's home",
  'agent-skill/mailbox.ts':
    'reads request files in the mailbox folder it made in its temp folder, never a checkout file; a session may write there, so each is opened with O_NOFOLLOW, must be a regular file with one link within a size cap, and is only ever parsed as a request that the API guards then check',
  'agent-skill/mcp-registration.ts': `${BUILDER_HOME}: Claude Code's own .claude.json`,
  'agent-skill/rules-file.ts': `${BUILDER_HOME}: the rules file 10db keeps there`,
  'api/app-static.ts': BUNDLE,
  'attachments/receive.ts': DATA_DIR,
  'builder-bridge/bridge.ts': `${DATA_DIR}: daemon.json and the skill's token`,
  'attachments/thumbnail.ts': DATA_DIR,
  'backups/index.ts': BUNDLE,
  'backups/restore.ts': `${DATA_DIR} for restore progress and directory sync, ${BUILDER_PICKED} for the export`,
  'catalogue/snapshot.ts': BUNDLE,
  'chat/checkout-branch.ts': GIT_DIR,
  'conversation/delivery-rules.ts': DATA_DIR,
  'conversation/fit-picture.ts':
    'reads only what sips just wrote in the temp folder made for that picture, never a checkout file',
  'conversation/full-output.ts': DATA_DIR,
  'conversation/inline-budget.ts': DATA_DIR,
  'conversation/pictures.ts': DATA_DIR,
  'daemon/frozen-kill.ts': DATA_DIR,
  'daemon/instance-lock.ts': DATA_DIR,
  'delivery/cleanup-report.ts': `${DATA_DIR}: the list of backups the last install pruned`,
  'delivery/kept-files.ts': DESCRIPTOR_ONLY,
  'delivery/lockfile-checksum.ts': `${DATA_DIR}: the lockfile's backup; the lockfile itself opens by openInRoot`,
  'delivery/migration-carry.ts':
    'opens by path only to overwrite a migration in place, after checking the path for a link; the journal opens by openInRoot',
  'delivery/node-modules-template.ts': `${DATA_DIR}: a template's marker; the checkout's files open by openInRoot`,
  'delivery/pnpm-binary.ts':
    "reads the first bytes of a pnpm on the builder's PATH, after checking it lies outside every checkout",
  'delivery/slack-picture-post.ts': DATA_DIR,
  'delivery/worktree-include.ts':
    "opens the checkout's file by openInRoot; its by-path open only creates the new file in the copy",
  'environment/agent-updates.ts': DATA_DIR,
  'onboarding/onboarding.ts': `${DATA_DIR}: the proof's picture and the log of what runs in a copy`,
  'environment/pinned-install.ts': DATA_DIR,
  'folders/inspect.ts': BUILDER_PICKED,
  'git/branch-update.ts': GIT_DIR,
  'git/git.ts': `${GIT_DIR}, and a merge's own temp files; a checkout's file opens by openInRoot`,
  'git/left-on-disk.ts': DESCRIPTOR_ONLY,
  'git/run-as-builder.ts': GIT_DIR,
  'goals/adopt.ts': BUILDER_PICKED,
  'inbox/guardrail-revert.ts': `${DATA_DIR}: the kept copy of a reverted file`,
  'linear/reporter-agent-upload.ts': DATA_DIR,
  'linear/reporter-pictures.ts': DATA_DIR,
  'mcp/browser-files.ts':
    "opens by path only to create a new file in a lane's temp dir, in a folder it holds by descriptor; an upload opens by openInRoot",
  'mcp/design-check-tool.ts': DATA_DIR,
  'pass/close.ts': DATA_DIR,
  'pictures/command-runs.ts': DATA_DIR,
  'pictures/copy-app.ts': DATA_DIR,
  'pictures/copy-setup-action.ts': WRITE_ONLY,
  'pictures/pictures.ts': DATA_DIR,
  'pictures/sign-in.ts': DATA_DIR,
  'pictures/storage-state.ts': DATA_DIR,
  'plan-record/approved-mockups.ts': DATA_DIR,
  'plan-record/export.ts': BUILDER_PICKED,
  'preview/log-tail.ts': DATA_DIR,
  'plan-record/read-bundle.ts': BUILDER_PICKED,
  'projects/project-icons.ts': DATA_DIR,
  'review-door/door-host.ts': DATA_DIR,
  'review-door/main.ts': DATA_DIR,
  'review-links/shipped-router.ts': BUNDLE,
  'review-tunnel/tunnel.ts': DATA_DIR,
  'runner/turn-checks.ts': DATA_DIR,
  'runtime-files/dev-ui-token.ts': DATA_DIR,
  'runtime-files/files.ts': DATA_DIR,
  'runtime-files/running-daemon.ts': DATA_DIR,
  'sandbox/lane-processes.ts': FILES_ROOT,
  'sandbox/mcp-refusals.ts': FILES_ROOT,
  'sandbox/mise-config.ts': BUILDER_HOME,
  'sandbox/plugin-wrapper.ts': BUILDER_HOME,
  'sandbox/secret-stat.ts': BUNDLE,
  'sandbox/setup-definitions.ts': `${BUILDER_HOME}, kept only when no lane can write its real path`,
  'sandbox/setup-dir.ts': `${BUILDER_HOME}: a kept plugin's command, a regular file and never a link`,
  'sandbox/temp-dir.ts': 'opens a folder without following a link, to check it; reads no file',
  'screens/screens.ts': DATA_DIR,
  'self-update/build-info.ts': BUNDLE,
  'self-update/script-installer.ts': DATA_DIR,
  'session-setup/installed-plugins.ts': BUILDER_HOME,
  'session-setup/imports.ts': `${BUILDER_HOME}; a target inside a lane-writable root opens by openInRoot`,
  'session-setup/instructions.ts': `${BUILDER_HOME}; checkout files open by openInRoot`,
  'session-setup/kind-skills.ts': `${BUILDER_HOME}: the SKILL.md of a builder skill a kind names`,
  'session-setup/skill-listing.ts': BUILDER_HOME,
  'session-setup/your-mcp-config.ts': BUILDER_HOME,
  'sessions/claude-onboarding.ts': BUILDER_HOME,
  'sessions/codex-home.ts': BUILDER_HOME,
  'sessions/fake-script.ts': FAKE,
  'sessions/fake-session.ts': FAKE,
  'sessions/open-in-root.ts': DESCRIPTOR_ONLY,
  'sessions/project-settings.ts': `${BUILDER_HOME}; the project's settings open by openInRoot`,
  'sessions/repo-config-file.ts': `${DESCRIPTOR_ONLY}; readRepoFileBytes is for the builder's own files`,
  'shape/mockup-rows.ts': DATA_DIR,
  'shape/plan-parts.ts': DATA_DIR,
  'shape/service.ts': DATA_DIR,
  'takeover/files.ts': DATA_DIR,
  'watchdog/worker.ts': WRITE_ONLY,
};

const DAEMON_SRC = 'apps/daemon/src/';

/** Every daemon module but its tests, relative to `apps/daemon/src/`. */
const daemonModules = (): string[] =>
  globSync(`${DAEMON_SRC}**/*.ts`, { cwd: repoRoot })
    .filter((file) => !file.endsWith('.test.ts') && !file.includes('/codex-generated/'))
    .map((file) => file.slice(DAEMON_SRC.length))
    .sort();

describe('no daemon read of a checkout file opens it by path', () => {
  const flagged = daemonModules().filter((file) =>
    opensByPath(readFileSync(`${repoRoot}/${DAEMON_SRC}${file}`, 'utf8')),
  );

  it('names every module that opens a file by path, with why', () => {
    expect(
      flagged.filter((file) => !(file in BY_PATH)),
      'modules that open a file by path; read a checkout file with readRepoFileBytesIn, readRepoConfigFileIn or readRepoBytesIn (sessions), or list the module in BY_PATH with why it reads no lane-writable file',
    ).toEqual([]);
  });

  it('lists no module that no longer opens a file by path', () => {
    expect(
      Object.keys(BY_PATH).filter((file) => !flagged.includes(file)),
      'BY_PATH entries for modules that no longer open a file by path; remove them',
    ).toEqual([]);
  });
});
