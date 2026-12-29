import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { AgentSkillInfo, AgentSkillStatus, SKILL_VERSION_HEADER } from '@10db/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { installedSkillDir } from '../src/agent-skill';
import { startDaemon, type RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { createSkillFixture } from './agent-skill-daemon';
import { tempDir, type TempDir } from './fixtures';

const VERSION = '0123456789ab';
const cleanups: (() => void)[] = [];
const daemons: RunningDaemon[] = [];

afterEach(async () => {
  for (const daemon of daemons.splice(0)) await daemon.stop();
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function scratch(name: string): TempDir {
  const dir = tempDir(name);
  cleanups.push(() => {
    dir.cleanup();
  });
  return dir;
}

async function start(placement: 'installable' | 'other_data_dir') {
  const data = scratch('skill start data');
  const home = scratch('skill start home');
  const worktrees = scratch('skill start worktrees');
  const shipped = scratch('skill start shipped');
  writeFileSync(join(shipped.path, 'SKILL.md'), 'skill');
  writeFileSync(join(shipped.path, 'tendb.mjs'), 'cli');
  writeFileSync(join(shipped.path, 'VERSION'), `${VERSION}\n`);
  const daemon = await startDaemon({
    sandbox: null,
    dataDir: data.path,
    worktreeRoot: worktrees.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    builderHome: home.path,
    agentSkill:
      placement === 'installable'
        ? { kind: 'installable', shippedDir: shipped.path }
        : { kind: 'not_installable', reason: 'other_data_dir', shippedDir: shipped.path },
  });
  daemons.push(daemon);
  const get = (path: string, headers: Record<string, string> = {}) =>
    fetch(`${daemon.url}${path}`, {
      headers: { Authorization: `Bearer ${daemon.token}`, ...headers },
    });
  return { home: home.path, get };
}

describe('a started daemon and the agent skill', () => {
  it('installs and links on start, serves its status, and refuses a skill of another version', async () => {
    const { home, get } = await start('installable');
    expect(readlinkSync(join(home, '.claude', 'skills', '10db-task'))).toBe(
      installedSkillDir(home),
    );
    expect(readlinkSync(join(home, '.agents', 'skills', '10db-task'))).toBe(
      installedSkillDir(home),
    );

    const status = AgentSkillStatus.parse(await (await get('/settings/agent-skill')).json());
    expect(status).toMatchObject({
      enabled: true,
      installable: true,
      version: VERSION,
      installedVersion: VERSION,
      error: null,
    });
    const info = AgentSkillInfo.parse(await (await get('/agent-skill')).json());
    expect(info.version).toBe(VERSION);

    expect((await get('/projects', { [SKILL_VERSION_HEADER]: VERSION })).status).toBe(200);
    expect((await get('/projects', { [SKILL_VERSION_HEADER]: 'bbbbbbbbbbbb' })).status).toBe(409);
  });

  it("runs no claude of 10db's or a project's to change the builder's settings", async () => {
    const skill = createSkillFixture('skill planted');
    try {
      const [tools, linked] = [join(skill.dataDir, 'tools'), join(skill.home, 'linked')];
      const plant = (dir: string): void => {
        writeFileSync(join(dir, 'claude'), '#!/bin/sh\n: > "$0.ran"\n');
        chmodSync(join(dir, 'claude'), 0o755);
      };
      mkdirSync(tools, { recursive: true });
      plant(tools);
      writeFileSync(join(skill.home, '.claude.json'), '{}');
      const { api } = await skill.start({
        agentSkill: { kind: 'installable', shippedDir: skill.shipped },
        agentServerBridge: { node: '/n/tendb-node', script: '/n/builder-mcp.mjs' },
        loginEnv: {
          vars: () => ({ PATH: `${tools}:${linked}` }),
          status: () => ({ warning: null }),
          tryAgain: () => Promise.resolve(),
        },
      });
      const { repoPath } = await skill.createProject('demo');
      plant(repoPath);
      symlinkSync(repoPath, linked);

      await api.put('/settings/agent-skill', AgentSkillStatus, { enabled: true });
      const states = async () =>
        (await api.get('/settings/agent-skill', AgentSkillStatus)).servers.map((s) => s.state);
      await expect.poll(states, { timeout: 15_000 }).not.toContain('checking');
      expect(await states()).toEqual(['not_installed', 'not_installed']);
      expect([tools, repoPath].map((dir) => existsSync(join(dir, 'claude.ran')))).toEqual([
        false,
        false,
      ]);
    } finally {
      await skill.close();
    }
  });

  it('on another data dir creates nothing in the home and still serves the setting', async () => {
    const { home, get } = await start('other_data_dir');
    expect(existsSync(join(home, '.10db'))).toBe(false);
    expect(existsSync(join(home, '.claude'))).toBe(false);
    expect(existsSync(join(home, '.agents'))).toBe(false);
    const status = AgentSkillStatus.parse(await (await get('/settings/agent-skill')).json());
    expect(status.installable).toEqual({ reason: 'other_data_dir' });
    expect(readdirSync(home)).toEqual([]);
  });
});
