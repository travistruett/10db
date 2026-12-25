import { execFile } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import { ProjectDto } from '@10db/contracts';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, tempDir } from './fixtures';

const Result = z.object({ code: z.number(), stdout: z.string(), stderr: z.string() });

/** One disposable HOME, bundled skill and daemon, for a test or a suite that shares a project. */
export function createSkillFixture(name: string) {
  const home = tempDir(`${name} home`);
  const shipped = tempDir(`${name} skill`);
  const dataDir = join(home.path, 'Library', 'Application Support', '10db');
  const repos: { cleanup(): void }[] = [];
  let running: RunningDaemon | undefined;
  let api: ReturnType<typeof apiClient> | undefined;
  return {
    home: home.path,
    shipped: shipped.path,
    dataDir,
    repos,
    async start(extra: Partial<Parameters<typeof startDaemonWithProfiles>[0]> = {}) {
      const { version } = await buildAgentSkill(shipped.path);
      // An existing, empty data directory gets the migrated template, just as on a restart.
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const daemon = await startDaemonWithProfiles({
        sandbox: null,
        dataDir,
        port: 0,
        adapter: new FakeAdapter({}),
        logLevel: 'warn',
        caffeinate: () => null,
        watch: false,
        builderHome: home.path,
        agentSkill: { kind: 'not_installable', reason: 'other_data_dir', shippedDir: shipped.path },
        ...extra,
      });
      running = daemon;
      api = apiClient(daemon.url, daemon.token);
      return { daemon, api, version };
    },
    /** A shared-workspace project on a fresh repository, made through the started daemon. */
    async createProject(
      name: string,
      areas: unknown[] = [{ name: 'src', globs: ['src/**'] }],
    ): Promise<ProjectDto> {
      if (!api) throw new Error('the fixture has no daemon');
      const repo = createTempRepo();
      repos.push(repo);
      return api.post('/projects', ProjectDto, {
        name,
        repoPath: realpathSync(repo.path),
        gateCommand: 'make gate',
        workspaceMode: 'shared',
        areas,
      });
    },
    /** The CLI runs asynchronously so the daemon in this process can answer. */
    async cli(args: string[], cwd = home.path) {
      try {
        const { stdout, stderr } = await promisify(execFile)(
          process.execPath,
          [join(shipped.path, 'tendb.mjs'), ...args],
          { cwd, env: { HOME: cwd, PATH: process.env['PATH'] } },
        );
        return { code: 0, stdout, stderr };
      } catch (error) {
        return Result.parse(error);
      }
    },
    async close() {
      try {
        await running?.stop();
      } finally {
        for (const dir of [home, shipped, ...repos]) dir.cleanup();
      }
    },
  };
}

export type SkillFixture = ReturnType<typeof createSkillFixture>;
