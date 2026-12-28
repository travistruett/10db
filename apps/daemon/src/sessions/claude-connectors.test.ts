import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mintId } from '@10db/contracts';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { CONNECTOR_TTL_MS, createConnectorDirectory } from './claude-connectors';
import type { QueryFn } from './claude-session';

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const connector = (name: string) => ({ name, url: `https://mcp.example.com/${name}`, id: name });

/** A probe's server list holding `names` as claude.ai connectors, all connected. */
const listing = (...names: string[]) =>
  names.map((name) => {
    const { url, id } = connector(name);
    return {
      name,
      status: 'connected',
      scope: 'claudeai',
      config: { type: 'claudeai-proxy', url, id },
    };
  });

/** A directory whose probes read whatever `answer` returns at the time. */
function directory(clock: ManualClock, answer: () => Promise<unknown>) {
  const probeRoot = mkdtempSync(join(tmpdir(), 'connector-probe-'));
  roots.push(probeRoot);
  // The probe calls only these Query members.
  const query: QueryFn = () =>
    ({ mcpServerStatus: answer, close: () => undefined }) as unknown as Query;
  return createConnectorDirectory({
    query,
    claudePath: '/usr/local/bin/claude',
    probeRoot,
    clock,
    logger: silentLogger,
  });
}

describe("an account's kept connector list", () => {
  it('answers at once when it has expired, and a probe refreshes it for the next read', async () => {
    const clock = new ManualClock();
    let answer = (): Promise<unknown> => Promise.resolve(listing('linear'));
    const connectors = directory(clock, () => answer());
    const account = mintId('Account');
    const read = () => connectors.list(account, {});
    /** A read that doesn't wait for a probe: one that does is still waiting a turn later. */
    const atOnce = () =>
      Promise.race([
        read(),
        new Promise((resolve) => {
          setImmediate(() => {
            resolve('waiting');
          });
        }),
      ]);
    await expect(read()).resolves.toEqual([connector('linear')]);

    clock.advance(CONNECTOR_TTL_MS + 1);
    let finish: (status: unknown) => void = () => undefined;
    answer = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    await expect(atOnce()).resolves.toEqual([connector('linear')]);
    await vi.waitFor(() => {
      finish(listing('linear', 'figma'));
      expect(connectors.peek(account)).toEqual([connector('linear'), connector('figma')]);
    }, 20_000);

    // A refresh that fails keeps the list read before.
    clock.advance(CONNECTOR_TTL_MS + 1);
    answer = () => Promise.reject(new Error('claude.ai did not answer'));
    await expect(atOnce()).resolves.toHaveLength(2);
    await vi.waitFor(() => {
      expect(connectors.peek(account)).toHaveLength(2);
    }, 20_000);
    await connectors.stop();
  });
});
