import { PassThrough } from 'node:stream';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ManualClock } from '../clock';
import { createStdioRpc, StdioRpcError, type StdioChild } from './stdio-rpc';
import { createCodexRpc, spawnAppServer } from './codex-app-server';

function controlledChild() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let exit: ((code: number | null) => void) | undefined;
  const child: StdioChild = {
    pid: 42,
    stdin,
    stdout,
    stderr,
    kill: () => true,
    once: (_event, listener) => {
      exit = listener;
      return child;
    },
  };
  return {
    child,
    stdout,
    stderr,
    exit(code: number | null) {
      exit?.(code);
    },
  };
}

it('accepts a complete final reply buffered after child exit', async () => {
  const controlled = controlledChild();
  const rpc = createStdioRpc(controlled.child, { warn: vi.fn() }, 'peer');
  const answer = rpc.call('last', {}, z.object({ text: z.string() }));

  controlled.exit(0);
  controlled.stdout.end(`${JSON.stringify({ id: 1, result: { text: 'done' } })}\n`);
  controlled.stderr.end();

  await expect(answer).resolves.toEqual({ text: 'done' });
  await expect(rpc.exited).resolves.toEqual({ code: 0, stderr: '' });
});

it('rejects an incomplete final reply after both streams drain', async () => {
  const controlled = controlledChild();
  const rpc = createStdioRpc(controlled.child, { warn: vi.fn() }, 'peer');
  const answer = rpc.call('last', {}, z.string());

  controlled.exit(0);
  controlled.stdout.end('{"id":1,"result":"unfinished"');
  controlled.stderr.end();

  await expect(answer).rejects.toBeInstanceOf(StdioRpcError);
  await expect(rpc.exited).resolves.toEqual({ code: 0, stderr: '' });
});

it('bounds an inherited pipe that stays open after child exit', async () => {
  const controlled = controlledChild();
  const clock = new ManualClock();
  const rpc = createStdioRpc(controlled.child, { warn: vi.fn() }, 'peer', clock);
  const answer = rpc.call('never', {}, z.string());
  let exited = false;
  void rpc.exited.then(() => {
    exited = true;
  });

  controlled.exit(7);
  clock.advance(999);
  await Promise.resolve();
  expect(exited).toBe(false);
  clock.advance(1);

  await expect(answer).rejects.toBeInstanceOf(StdioRpcError);
  await expect(rpc.exited).resolves.toEqual({ code: 7, stderr: '' });
  expect(clock.pendingTimers()).toBe(0);
});

it('drains both wrappers when the executable is missing', async () => {
  const child = spawnAppServer('/10db/missing/codex', {});
  const drained = Promise.all([once(child.stdout, 'end'), once(child.stderr, 'end')]);
  const rpc = createCodexRpc(child, { warn: vi.fn() });

  const exited = await rpc.exited;
  expect(exited.code).toBeNull();
  expect(exited.stderr).toContain('ENOENT');
  await drained;
});
