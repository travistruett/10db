import { ANSWERER_HEADER, Answerer } from '@10db/contracts';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type APIRequestContext } from '@playwright/test';
import { z } from 'zod';
import { daemonUrl } from './daemon-url';
import { E2E_DIR, E2E_TOKEN } from './paths';

const Created = z.looseObject({ id: z.string() });

/** The UI token's header, for the daemon's own routes. */
export const auth = { Authorization: `Bearer ${E2E_TOKEN}`, [ANSWERER_HEADER]: Answerer.Builder };

/** A disposable repository for the project, with `files` committed; git config comes from nowhere but this repo. */
export function createRepository(
  repo: string,
  files: Readonly<Record<string, string>>,
  published = false,
  originUrl?: string,
): void {
  // A retry runs this again, and only the worker's own folder is cleared between attempts.
  rmSync(repo, { recursive: true, force: true });
  rmSync(`${repo}-origin.git`, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  const globalConfig = join(E2E_DIR, 'shape-gitconfig');
  writeFileSync(globalConfig, '');
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: globalConfig,
  };
  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: repo, env, stdio: 'ignore' });
  };
  git('init', '-b', 'main');
  git('config', 'maintenance.auto', 'false');
  git('config', 'gc.auto', '0');
  git('config', 'user.email', 'e2e@10db.invalid');
  git('config', 'user.name', '10db e2e');
  git('config', 'commit.gpgsign', 'false');
  const all = { 'README.md': '# shape e2e\n', ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git('add', ...Object.keys(all));
  git('commit', '-m', 'Initial commit');
  if (!published) return;
  // An origin that has the first commit: what 10db reads from the base branch as origin has it.
  const origin = `${repo}-origin.git`;
  git('init', '--bare', '-b', 'main', origin);
  for (const setting of ['maintenance.auto=false', 'gc.auto=0', 'receive.autogc=false']) {
    const [name = '', value = ''] = setting.split('=');
    git('--git-dir', origin, 'config', name, value);
  }
  git('remote', 'add', 'origin', origin);
  git('push', '-u', 'origin', 'main');
  // Set before 10db first sees the project: it records origin's URL then, and refuses another one later.
  if (originUrl !== undefined) git('remote', 'set-url', 'origin', originUrl);
}

/** An area as `POST /projects` takes it. */
interface Area {
  readonly name: string;
  readonly globs: readonly string[];
  readonly catchAll?: boolean;
  readonly role?: 'page' | 'shared';
  readonly route?: string;
}

/** A project on its own repository, so one spec's tasks never meet another's. */
export async function createProject(
  request: APIRequestContext,
  name: string,
  areas: readonly Area[] = [{ name: 'repo', globs: ['**'] }],
  files: Readonly<Record<string, string>> = {},
  delivery: 'local' | 'pull_request' = 'local',
  published = false,
  originUrl?: string,
): Promise<string> {
  const repo = join(E2E_DIR, `${name}-repo`);
  createRepository(repo, files, published, originUrl);
  const created = await request.post(`${daemonUrl}/projects`, {
    headers: auth,
    data: {
      name,
      repoPath: repo,
      gateCommand: 'true',
      areas,
      handoffPct: 40,
      nudgePct: 50,
      delivery,
      workspaceMode: 'shared',
    },
  });
  expect(created.ok()).toBe(true);
  return Created.parse(await created.json()).id;
}
