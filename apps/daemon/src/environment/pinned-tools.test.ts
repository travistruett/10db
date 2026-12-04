import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildClaudeTarball, pinForTarball, servingTarball } from '../../test/pinned-tarball';
import { tempDir } from '../../test/fixtures';
import { AGENT_PINS } from './agent-pins';
import { pinnedToolsRoot, removePinned } from './pinned-install';
import {
  AgentState,
  startPinnedTools,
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
    expect(claude(tools)?.state).toBe(AgentState.Ready);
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
    expect(claude(tools)?.state).toBe(AgentState.Refused);
    expect(claude(tools)?.problem).toContain('--version failed: timed out after 20 ms');
    await vi.waitFor(
      () => {
        expect(claude(tools)?.state).toBe(AgentState.Ready);
      },
      { timeout: 20_000 },
    );
    expect(claude(tools)?.problem).toBeNull();
  });
});
