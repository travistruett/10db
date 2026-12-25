import { AgentCopyState } from '@10db/contracts';
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildClaudeTarball, pinForTarball, servingTarball } from '../../test/pinned-tarball';
import { tempDir } from '../../test/fixtures';
import type { AgentChecks } from './agent-checks';
import { AGENT_PINS } from './agent-pins';
import { readUpdates } from './agent-updates';
import { extractWithTar, pinnedToolsRoot, removePinned, tarballIntegrity } from './pinned-install';
import {
  CopyVerdict,
  CRASHED_SESSIONS,
  CRASHES_BEFORE_ROLLBACK,
  startPinnedTools,
  type AgentTrial,
  type PinnedProbe,
  type RunningAgentTools,
} from './pinned-tools';

let dir: { path: string; cleanup(): void };
let dataDir: string;
let running: RunningAgentTools | null = null;
beforeEach(() => {
  dir = tempDir('pinned-tools');
  dataDir = join(dir.path, 'data');
});
afterEach(async () => {
  running?.stop();
  running = null;
  await removePinned(pinnedToolsRoot(dataDir));
  dir.cleanup();
});

async function start(probe: PinnedProbe): Promise<RunningAgentTools> {
  const tarball = buildClaudeTarball(dir.path, 'claude', '1.2.3');
  const pin = await pinForTarball(tarball);
  running = startPinnedTools({
    dataDir,
    pins: { ...AGENT_PINS, claude: pin },
    overrides: { codex: '/bin/echo' },
    install: servingTarball(tarball),
    probe: (path, env, timeoutMs) =>
      path === '/bin/echo'
        ? Promise.resolve({ ok: true, version: AGENT_PINS.codex.version })
        : probe(path, env, timeoutMs),
    fetchLatest: () => Promise.resolve('1.2.3'),
    fetchChecks: () => Promise.resolve(null),
    probeTimeoutsMs: [10, 20],
    probeRecheckMs: 20,
  });
  await running.settled();
  return running;
}

const claude = (tools: RunningAgentTools) => tools.statuses().find((s) => s.tool === 'claude');

describe('a pinned tool whose --version probe fails', () => {
  it('is probed again with a longer wait before it is refused', async () => {
    const waits: number[] = [];
    const tools = await start((_path, _env, timeoutMs) => {
      waits.push(timeoutMs);
      return Promise.resolve(
        waits.length === 1
          ? { ok: false, reason: 'timed out after 10 ms' }
          : { ok: true, version: '1.2.3 (Claude Code)' },
      );
    });
    expect(waits).toEqual([10, 20]);
    expect(claude(tools)?.state).toBe(AgentCopyState.Ready);
  });

  it('is refused with the reason the probe gave, then checked again on its own until it runs', async () => {
    let calls = 0;
    const tools = await start(() => {
      calls += 1;
      return Promise.resolve(
        calls <= 2
          ? { ok: false, reason: 'timed out after 20 ms' }
          : { ok: true, version: '1.2.3 (Claude Code)' },
      );
    });
    expect(claude(tools)?.state).toBe(AgentCopyState.Refused);
    expect(claude(tools)?.problem).toContain('--version failed: timed out after 20 ms');
    await vi.waitFor(
      () => {
        expect(claude(tools)?.state).toBe(AgentCopyState.Ready);
      },
      { timeout: 20_000 },
    );
    expect(claude(tools)?.problem).toBeNull();
  });
});

/** The registry: a tarball per release, each printing its version; the newest is whatever `latest` says. */
interface Registry {
  latest: string;
  readonly tarballs: Map<string, string>;
  release(version: string): Promise<void>;
}

function registry(): Registry {
  const tarballs = new Map<string, string>();
  return {
    latest: '1.2.3',
    tarballs,
    release: (version) => {
      tarballs.set(
        version,
        buildClaudeTarball(dir.path, `claude-${version}`, `${version} (Claude Code)`),
      );
      return Promise.resolve();
    },
  };
}

const versionInPath = (path: string): string =>
  /claude-(\d+\.\d+\.\d+)-darwin-arm64/.exec(path)?.[1] ?? 'unknown';

interface AdoptingOptions {
  readonly pinVersion?: string;
  readonly integrity?: (version: string) => Promise<string>;
  readonly probe?: PinnedProbe;
  /** Whether the download of `url` fails as a dropped connection does. */
  readonly downloadFails?: (url: string) => boolean;
  /** CI's verdicts as the feed reads now. */
  readonly checks?: () => AgentChecks | null;
}

async function startAdopting(npm: Registry, opts: AdoptingOptions = {}) {
  const pinVersion = opts.pinVersion ?? '1.2.3';
  const pinTarball = npm.tarballs.get(pinVersion);
  if (pinTarball === undefined) throw new Error(`no tarball for ${pinVersion}`);
  const pin = await pinForTarball(pinTarball, pinVersion);
  const downloads: string[] = [];
  const tools = startPinnedTools({
    dataDir,
    pins: { ...AGENT_PINS, claude: pin },
    overrides: { codex: '/bin/echo' },
    install: {
      download: (url, to) => {
        downloads.push(url);
        if (opts.downloadFails?.(url)) return Promise.reject(new TypeError('fetch failed'));
        const version =
          url === pin.tarballUrl ? pinVersion : /-(\d+\.\d+\.\d+)\.tgz$/.exec(url)?.[1];
        const tarball = version === undefined ? undefined : npm.tarballs.get(version);
        if (tarball === undefined) return Promise.reject(new Error(`${url} answered 404`));
        copyFileSync(tarball, to);
        return Promise.resolve();
      },
      extract: extractWithTar,
    },
    probe: (path, env, timeoutMs) => {
      if (path === '/bin/echo')
        return Promise.resolve({ ok: true, version: AGENT_PINS.codex.version });
      if (opts.probe) return opts.probe(path, env, timeoutMs);
      return Promise.resolve({ ok: true, version: `${versionInPath(path)} (Claude Code)` });
    },
    fetchLatest: () => Promise.resolve(npm.latest),
    fetchChecks: () => Promise.resolve(opts.checks?.() ?? null),
    fetchIntegrity: (_tool, version) => {
      if (opts.integrity) return opts.integrity(version);
      const tarball = npm.tarballs.get(version);
      return tarball === undefined
        ? Promise.reject(new Error('not found'))
        : tarballIntegrity(tarball);
    },
    probeTimeoutsMs: [10],
    probeRecheckMs: 60_000,
  });
  running = tools;
  await tools.settled();
  return { tools, downloads };
}

const passes: AgentTrial = () => Promise.resolve({ ok: true });
const always = () => true;

describe('a newer Claude Code release of the same major', () => {
  it('is fetched, checked and used for new sessions, with the copy before it kept to go back to', async () => {
    const npm = registry();
    await npm.release('1.2.3');
    await npm.release('1.2.4');
    npm.latest = '1.2.4';
    const { tools } = await startAdopting(npm);
    const tried: string[] = [];
    await tools.connect({
      autoUpdate: always,
      trial: (tool, path) => {
        tried.push(`${tool} ${path}`);
        return Promise.resolve({ ok: true });
      },
    });
    await tools.settled();
    const status = claude(tools);
    expect(status?.running).toBe('1.2.4');
    expect(status?.pinned).toBe('1.2.3');
    expect(status?.path).toContain('claude-1.2.4-darwin-arm64');
    expect(status?.lastUpdatedAt).not.toBeNull();
    expect(status?.newerRelease).toBeNull();
    expect(tried).toEqual([`claude ${status?.path ?? ''}`]);
    const recorded = readUpdates(dataDir).claude;
    expect(recorded?.adopted?.version).toBe('1.2.4');
    expect(recorded?.fallback?.version).toBe('1.2.3');
    expect(existsSync(join(pinnedToolsRoot(dataDir), 'claude-1.2.3-darwin-arm64'))).toBe(true);
  });

  it.each([
    {
      failing: 'its registry checksum',
      opts: { integrity: () => tarballIntegrity(join(dir.path, 'claude-1.2.3.tgz')) },
      trial: passes,
      reason: 'checksum',
    },
    {
      failing: '--version',
      opts: {
        probe: (path: string) =>
          Promise.resolve(
            path.includes('1.2.4')
              ? { ok: false as const, reason: 'it crashed' }
              : { ok: true as const, version: '1.2.3 (Claude Code)' },
          ),
      },
      trial: passes,
      reason: 'it crashed',
    },
    {
      failing: 'the account check',
      opts: {},
      trial: () => Promise.resolve({ ok: false as const, reason: 'it reported another account' }),
      reason: 'it reported another account',
    },
  ])(
    'is set aside when it fails $failing, and the old copy runs until it is fetched again',
    async ({ opts, trial, reason }) => {
      const npm = registry();
      await npm.release('1.2.3');
      await npm.release('1.2.4');
      npm.latest = '1.2.4';
      const { tools } = await startAdopting(npm, opts);
      await tools.connect({ autoUpdate: always, trial });
      await tools.settled();
      expect(claude(tools)?.running).toBe('1.2.3');
      expect(claude(tools)?.state).toBe(AgentCopyState.Ready);
      expect(claude(tools)?.path).toContain('claude-1.2.3-darwin-arm64');
      expect(claude(tools)?.setAside?.version).toBe('1.2.4');
      expect(claude(tools)?.setAside?.reason).toContain(reason);
      expect(readUpdates(dataDir).claude?.setAside?.version).toBe('1.2.4');
      expect(existsSync(join(pinnedToolsRoot(dataDir), 'claude-1.2.4-darwin-arm64'))).toBe(false);
      // The next poll leaves it aside; only Fetch It Again tries it once more.
      await tools.retry();
      await tools.settled();
      expect(claude(tools)?.running).toBe('1.2.3');
      await tools.connect({ autoUpdate: always, trial: passes });
      await tools.settled();
      expect(claude(tools)?.running).toBe('1.2.3');
      if (reason !== 'it reported another account') return;
      await tools.fetchAgain('claude');
      await tools.settled();
      expect(claude(tools)?.running).toBe('1.2.4');
      expect(claude(tools)?.setAside).toBeNull();
    },
  );

  it.each([
    { unreachable: 'the registry document', down: { integrity: true } },
    { unreachable: 'the download', down: { download: true } },
    { unreachable: 'the account', down: { account: true } },
  ])(
    'is not set aside while $unreachable cannot be reached, and is adopted at the next poll that reaches it',
    async ({ down }) => {
      const npm = registry();
      await npm.release('1.2.3');
      await npm.release('1.2.4');
      npm.latest = '1.2.4';
      const offline = { integrity: false, download: false, account: false, ...down };
      const { tools } = await startAdopting(npm, {
        integrity: (version) =>
          offline.integrity
            ? Promise.reject(new TypeError('fetch failed'))
            : tarballIntegrity(join(dir.path, `claude-${version}.tgz`)),
        downloadFails: (url) => offline.download && url.includes('1.2.4'),
      });
      const trial: AgentTrial = () =>
        Promise.resolve(
          offline.account
            ? { ok: false, unreachable: true, reason: 'it could not read account "Work"' }
            : { ok: true },
        );
      await tools.connect({ autoUpdate: always, trial });
      await tools.settled();
      expect(claude(tools)?.running).toBe('1.2.3');
      expect(claude(tools)?.state).toBe(AgentCopyState.Ready);
      expect(claude(tools)?.setAside).toBeNull();
      expect(claude(tools)?.newerRelease).toBe('1.2.4');
      expect(readUpdates(dataDir).claude?.setAside ?? null).toBeNull();
      offline.integrity = false;
      offline.download = false;
      offline.account = false;
      await tools.retry();
      await tools.settled();
      expect(claude(tools)?.running).toBe('1.2.4');
      expect(claude(tools)?.setAside).toBeNull();
    },
  );

  it('is held while CI failed it, and adopted once a later run passes it', async () => {
    const npm = registry();
    await npm.release('1.2.3');
    await npm.release('1.2.4');
    npm.latest = '1.2.4';
    const verdict = (ok: boolean): AgentChecks => ({
      version: 1,
      tools: {
        claude: {
          '1.2.4': {
            ok,
            failed: ok ? [] : ['claude adapter > runs a turn'],
            run: 'https://github.com/travistruett/10db/actions/runs/1',
            at: '2026-12-08T00:00:00Z',
          },
        },
      },
    });
    let checks = verdict(false);
    const { tools, downloads } = await startAdopting(npm, { checks: () => checks });
    await tools.connect({ autoUpdate: always, trial: passes });
    await tools.settled();
    expect(claude(tools)?.running).toBe('1.2.3');
    expect(claude(tools)?.setAside?.version).toBe('1.2.4');
    expect(claude(tools)?.setAside?.reason).toContain('claude adapter > runs a turn');
    expect(downloads).toHaveLength(1);
    expect(readUpdates(dataDir).claude?.setAside ?? null).toBeNull();
    checks = verdict(true);
    await tools.retry();
    await tools.settled();
    expect(claude(tools)?.running).toBe('1.2.4');
    expect(claude(tools)?.setAside).toBeNull();
  });

  it('is left alone while the switch is off', async () => {
    const npm = registry();
    await npm.release('1.2.3');
    await npm.release('1.2.4');
    npm.latest = '1.2.4';
    const { tools, downloads } = await startAdopting(npm);
    await tools.connect({ autoUpdate: () => false, trial: passes });
    await tools.settled();
    expect(claude(tools)?.running).toBe('1.2.3');
    expect(claude(tools)?.newerRelease).toBe('1.2.4');
    expect(downloads).toHaveLength(1);
    expect(readUpdates(dataDir).claude?.adopted ?? null).toBeNull();
  });

  it('is still run after a restart, until a 10db update brings a newer reviewed pin', async () => {
    const npm = registry();
    await npm.release('1.2.3');
    await npm.release('1.2.4');
    await npm.release('1.2.5');
    npm.latest = '1.2.4';
    const first = await startAdopting(npm);
    await first.tools.connect({ autoUpdate: always, trial: passes });
    await first.tools.settled();
    first.tools.stop();
    const again = await startAdopting(npm);
    expect(claude(again.tools)?.running).toBe('1.2.4');
    expect(claude(again.tools)?.path).toContain('claude-1.2.4-darwin-arm64');
    expect(again.downloads).toEqual([]);
    again.tools.stop();
    const bumped = await startAdopting(npm, { pinVersion: '1.2.5' });
    expect(claude(bumped.tools)?.running).toBe('1.2.5');
    expect(claude(bumped.tools)?.path).toContain('claude-1.2.5-darwin-arm64');
  });

  it('is rolled back to the copy before it when it crashes its first sessions, across a restart', async () => {
    const npm = registry();
    await npm.release('1.2.3');
    await npm.release('1.2.4');
    npm.latest = '1.2.4';
    const first = await startAdopting(npm);
    await first.tools.connect({ autoUpdate: always, trial: passes });
    await first.tools.settled();
    const adopted = claude(first.tools)?.path ?? '';
    first.tools.sessionEnded('claude', adopted, CopyVerdict.Crashed);
    // A stopped or rate-limited session says nothing about the copy, so it does not end the watch.
    first.tools.sessionEnded('claude', adopted, CopyVerdict.Neutral);
    await first.tools.settled();
    first.tools.stop();
    const { tools } = await startAdopting(npm);
    expect(claude(tools)?.path).toBe(adopted);
    for (let i = 1; i < CRASHES_BEFORE_ROLLBACK; i += 1)
      tools.sessionEnded('claude', adopted, CopyVerdict.Crashed);
    await tools.settled();
    expect(claude(tools)?.running).toBe('1.2.3');
    expect(claude(tools)?.path).toContain('claude-1.2.3-darwin-arm64');
    expect(claude(tools)?.setAside).toEqual({ version: '1.2.4', reason: CRASHED_SESSIONS });
    expect(readUpdates(dataDir).claude?.adopted ?? null).toBeNull();
  });

  it('is kept, across a restart, once one of its sessions goes well', async () => {
    const npm = registry();
    await npm.release('1.2.3');
    await npm.release('1.2.4');
    npm.latest = '1.2.4';
    const first = await startAdopting(npm);
    await first.tools.connect({ autoUpdate: always, trial: passes });
    await first.tools.settled();
    const adopted = claude(first.tools)?.path ?? '';
    first.tools.sessionEnded('claude', adopted, CopyVerdict.Crashed);
    first.tools.sessionEnded('claude', adopted, CopyVerdict.Proved);
    await first.tools.settled();
    first.tools.stop();
    const { tools } = await startAdopting(npm);
    for (let i = 0; i < CRASHES_BEFORE_ROLLBACK; i += 1)
      tools.sessionEnded('claude', adopted, CopyVerdict.Crashed);
    await tools.settled();
    expect(claude(tools)?.running).toBe('1.2.4');
    expect(claude(tools)?.setAside).toBeNull();
  });
});

describe('a newer Claude Code major', () => {
  it('is named in the status and never adopted by itself', async () => {
    const npm = registry();
    await npm.release('1.2.3');
    await npm.release('2.0.0');
    npm.latest = '2.0.0';
    const { tools, downloads } = await startAdopting(npm);
    await tools.connect({ autoUpdate: always, trial: passes });
    await tools.settled();
    expect(claude(tools)?.running).toBe('1.2.3');
    expect(claude(tools)?.newerMajor).toBe('2.0.0');
    expect(downloads).toHaveLength(1);
  });
});
