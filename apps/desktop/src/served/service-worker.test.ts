import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const WORKER_SOURCE = readFileSync(
  resolve(import.meta.dirname, '../../served-public/sw.js'),
  'utf8',
);
const ORIGIN = 'https://mac.example.ts.net';
const SHELL_URL = '/app/app.html';
/** `PAGE_WAIT_MS` in sw.js. */
const PAGE_WAIT_MS = 3_000;

interface FakeResponse {
  readonly ok: boolean;
  readonly label: string;
  clone(): FakeResponse;
}

function response(label: string): FakeResponse {
  const made: FakeResponse = { ok: true, label, clone: () => made };
  return made;
}

type FetchHandler = (event: {
  request: unknown;
  respondWith: (answer: Promise<FakeResponse>) => void;
}) => void;

/** Runs the worker's source against a fake scope: the kept shell, the network, and the fetch listener. */
function loadWorker(
  network: () => Promise<FakeResponse>,
  keeping: () => Promise<void> = () => Promise.resolve(),
) {
  const kept = new Map<string, FakeResponse>();
  const handlers = new Map<string, FetchHandler>();
  const cache = {
    // Storing a page finishes once `keeping` does, as it does only after the whole body is read.
    put: async (key: string, value: FakeResponse) => {
      await keeping();
      kept.set(key, value);
    },
    keys: () => Promise.resolve([]),
    delete: () => Promise.resolve(true),
  };
  const scope = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: FetchHandler) => {
      handlers.set(type, handler);
    },
  };
  const caches = {
    open: () => Promise.resolve(cache),
    match: (key: string) => Promise.resolve(kept.get(key)),
  };
  runInNewContext(WORKER_SOURCE, {
    self: scope,
    caches,
    fetch: network,
    URL,
    // The test's clock (fake timers), looked up when the worker asks.
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => {
      clearTimeout(timer);
    },
  });
  return {
    kept,
    open(): Promise<FakeResponse> {
      let answer: Promise<FakeResponse> | undefined;
      const fetchHandler = handlers.get('fetch');
      if (!fetchHandler) throw new Error('the worker listens for no fetch');
      fetchHandler({
        request: { method: 'GET', mode: 'navigate', url: `${ORIGIN}/app/inbox` },
        respondWith: (given) => {
          answer = given;
        },
      });
      if (!answer) throw new Error('the worker did not answer the page load');
      return answer;
    },
  };
}

describe('the phone app worker opening the page', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens the kept shell when the Mac does not answer, so the app can say it cannot reach it', async () => {
    // Tailscale off: the phone still holds the Mac's address and the request hangs.
    let lateAnswer: (value: FakeResponse) => void = () => undefined;
    const worker = loadWorker(
      () =>
        new Promise<FakeResponse>((resolve) => {
          lateAnswer = resolve;
        }),
    );
    worker.kept.set(SHELL_URL, response('kept shell'));

    const opened = worker.open();
    await vi.advanceTimersByTimeAsync(PAGE_WAIT_MS);
    expect((await opened).label).toBe('kept shell');

    // An answer that comes after the shell was opened is not kept in its place: its files were never fetched.
    lateAnswer(response('late page'));
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.kept.get(SHELL_URL)?.label).toBe('kept shell');
  });

  it('shows the Mac’s page when it answers, and keeps it for next time', async () => {
    const worker = loadWorker(() => Promise.resolve(response('new build')));
    worker.kept.set(SHELL_URL, response('kept shell'));

    expect((await worker.open()).label).toBe('new build');
    expect(worker.kept.get(SHELL_URL)?.label).toBe('new build');
  });

  it('does not let a slow keeping of the page it opened be undone by the wait running out', async () => {
    // The Mac's page arrives just inside the wait; storing it takes past it (a long body on a slow route).
    let finishKeeping: () => void = () => undefined;
    const worker = loadWorker(
      () =>
        new Promise<FakeResponse>((resolve) =>
          setTimeout(() => {
            resolve(response('new build'));
          }, 2_900),
        ),
      () =>
        new Promise<void>((resolve) => {
          finishKeeping = resolve;
        }),
    );
    worker.kept.set(SHELL_URL, response('kept shell'));

    const opened = worker.open();
    await vi.advanceTimersByTimeAsync(PAGE_WAIT_MS);
    expect((await opened).label).toBe('new build');

    // The page opened is the one kept, so the files it fetches are the ones its shell names.
    finishKeeping();
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.kept.get(SHELL_URL)?.label).toBe('new build');
  });

  it('opens the Mac’s page even when keeping it fails', async () => {
    const worker = loadWorker(
      () => Promise.resolve(response('new build')),
      () => Promise.reject(new Error('quota')),
    );
    worker.kept.set(SHELL_URL, response('kept shell'));

    expect((await worker.open()).label).toBe('new build');
  });
});
