import { QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInvalidationBatch } from './invalidation-batch';
import { DaemonQueryClient } from './query-client';

const WINDOW_MS = 1000;

describe('createInvalidationBatch', () => {
  const client = new DaemonQueryClient();
  const fetches: Record<string, number> = {};

  function watch(queryKey: readonly string[]): () => void {
    const name = queryKey.join('/');
    fetches[name] = 0;
    const observer = new QueryObserver(client, {
      queryKey,
      queryFn: () => {
        fetches[name] = (fetches[name] ?? 0) + 1;
        return Promise.resolve(name);
      },
      staleTime: Infinity,
    });
    return observer.subscribe(() => undefined);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    client.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads each list once for a burst, and a list another key covers only through that key', async () => {
    const stops = [watch(['tasks']), watch(['tasks', 'one']), watch(['inbox'])];
    await vi.advanceTimersByTimeAsync(0);
    const batch = createInvalidationBatch(client, WINDOW_MS);
    for (let i = 0; i < 20; i += 1) batch.add([['tasks'], ['tasks', 'one'], ['inbox']]);
    await vi.advanceTimersByTimeAsync(WINDOW_MS - 1);
    expect(fetches).toEqual({ tasks: 1, 'tasks/one': 1, inbox: 1 });
    await vi.advanceTimersByTimeAsync(1);
    expect(fetches).toEqual({ tasks: 2, 'tasks/one': 2, inbox: 2 });
    for (const stop of stops) stop();
  });

  it('reads an exact key as itself, and leaves the lists under it alone', async () => {
    const stops = [watch(['chat', 'one']), watch(['chat', 'one', 'items']), watch(['chats'])];
    await vi.advanceTimersByTimeAsync(0);
    const batch = createInvalidationBatch(client, WINDOW_MS);
    batch.addExact([['chat', 'one']]);
    await vi.advanceTimersByTimeAsync(WINDOW_MS);
    expect([fetches['chat/one'], fetches['chat/one/items'], fetches['chats']]).toEqual([2, 1, 1]);
    for (const stop of stops) stop();
  });

  it('keeps the window from its first key, so a steady stream still refreshes each window', async () => {
    const stop = watch(['inbox']);
    await vi.advanceTimersByTimeAsync(0);
    const batch = createInvalidationBatch(client, WINDOW_MS);
    for (let i = 0; i < 5; i += 1) {
      batch.add([['inbox']]);
      await vi.advanceTimersByTimeAsync(WINDOW_MS / 2);
    }
    expect(fetches['inbox']).toBe(1 + 2);
    stop();
  });

  /** A list still on its first read, which answers with what was true when it began. */
  function slowFirstRead() {
    let finish: (value: string) => void = () => undefined;
    const reads: string[] = [];
    const observer = new QueryObserver(client, {
      queryKey: ['work'],
      queryFn: () => {
        reads.push('started');
        if (reads.length > 1) return Promise.resolve('after the event');
        return new Promise<string>((resolve) => {
          finish = resolve;
        });
      },
      staleTime: Infinity,
    });
    const stop = observer.subscribe(() => undefined);
    return {
      reads,
      observer,
      stop,
      land: () => {
        finish('before the event');
      },
    };
  }

  it('reads a list again when an event arrives during its first read', async () => {
    const list = slowFirstRead();
    const batch = createInvalidationBatch(client, WINDOW_MS);
    batch.add([['work']]);
    await vi.advanceTimersByTimeAsync(WINDOW_MS);
    expect(list.reads).toHaveLength(1);
    list.land();
    await vi.advanceTimersByTimeAsync(0);
    expect(list.reads).toHaveLength(2);
    expect(list.observer.getCurrentResult().data).toBe('after the event');
    list.stop();
  });

  it('reads a list once more for mutations during its first read, and answers them after it', async () => {
    const list = slowFirstRead();
    const mutations = [
      client.invalidateQueries({ queryKey: ['work'] }),
      client.invalidateQueries({ queryKey: ['work'] }),
    ];
    list.land();
    await Promise.all(mutations);
    expect(list.reads).toHaveLength(2);
    expect(list.observer.getCurrentResult().data).toBe('after the event');
    list.stop();
  });

  it('drops what it holds when cancelled', async () => {
    const stop = watch(['inbox']);
    await vi.advanceTimersByTimeAsync(0);
    const batch = createInvalidationBatch(client, WINDOW_MS);
    batch.add([['inbox']]);
    batch.cancel();
    await vi.advanceTimersByTimeAsync(WINDOW_MS * 2);
    expect(fetches['inbox']).toBe(1);
    stop();
  });
});
