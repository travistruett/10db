import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInvalidationBatch } from './invalidation-batch';

const WINDOW_MS = 1000;

describe('createInvalidationBatch', () => {
  const client = new QueryClient();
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
